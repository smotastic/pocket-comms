import { GitHostOutbound, GitHostRefusedError } from '@pocket-comms/comms-application';
import {
  gitHostName,
  type GitHost,
  type GitHostUser,
  type RepositoryAddress,
} from '@pocket-comms/comms-domain';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';

// The git hosts of the memory core (spec 056): Gitea, GitHub and GitLab, one adapter each, on the
// host's REST API at the repository's own server, so self-hosted servers work too. Each reads the
// token's user, finds the repository and checks the right to push. The token travels only in the
// request's header; a redirect is not followed, so it never reaches another address. No reason
// holds the token.

export interface GitHostsOptions {
  /** How long one request may take. Default 10 seconds. */
  readonly timeout?: Duration.Input;
}

type Answer = { readonly status: number; readonly body: unknown };

const NullableString = Schema.optional(Schema.NullOr(Schema.String));

const GiteaUser = Schema.Struct({
  id: Schema.optional(Schema.Number),
  login: Schema.String,
  full_name: NullableString,
  email: NullableString,
});
const GitHubUser = Schema.Struct({
  id: Schema.optional(Schema.Number),
  login: Schema.String,
  name: NullableString,
  email: NullableString,
});
const GitLabUser = Schema.Struct({
  id: Schema.optional(Schema.Number),
  username: Schema.String,
  name: NullableString,
  commit_email: NullableString,
  public_email: NullableString,
  email: NullableString,
});
const PushPermission = Schema.Struct({
  permissions: Schema.optional(
    Schema.NullOr(Schema.Struct({ push: Schema.optional(Schema.Boolean) })),
  ),
});
const Access = Schema.optional(
  Schema.NullOr(Schema.Struct({ access_level: Schema.optional(Schema.Number) })),
);
const GitLabProject = Schema.Struct({
  permissions: Schema.optional(
    Schema.NullOr(Schema.Struct({ project_access: Access, group_access: Access })),
  ),
});

/** GitLab's Developer role, the lowest that may push. */
const GITLAB_DEVELOPER = 30;

const HINTS: Readonly<Record<GitHost, string>> = {
  gitea: 'Give it write:repository and write access to the repository.',
  github: 'Give it Contents: read and write on the repository.',
  gitlab: 'Give it write_repository and the role Developer or higher.',
};

const headersOf = (host: GitHost, token: string): Record<string, string> => {
  switch (host) {
    case 'gitea':
      return { authorization: `token ${token}` };
    case 'github':
      return {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
      };
    case 'gitlab':
      return { 'private-token': token };
  }
};

const nonEmpty = (value: string | null | undefined) =>
  value === null || value === undefined || value.trim() === '' ? undefined : value;

export const layer = ({ timeout = '10 seconds' }: GitHostsOptions = {}) =>
  Layer.succeed(
    GitHostOutbound,
    GitHostOutbound.of({
      identify: (host, address, token) =>
        identify(host, address, token, timeout).pipe(
          Effect.withSpan('GitHost.identify', { attributes: { host } }),
        ),
    }),
  );

const identify = (
  host: GitHost,
  address: RepositoryAddress,
  token: Redacted.Redacted<string>,
  timeout: Duration.Input,
) =>
  Effect.gen(function* () {
    const name = gitHostName(host);
    const refuse = (reason: string) => new GitHostRefusedError({ reason });
    const get = (path: string) =>
      Effect.tryPromise({
        try: async (signal): Promise<Answer> => {
          const response = await fetch(`${address.apiBase}${path}`, {
            signal,
            redirect: 'manual',
            headers: {
              accept: 'application/json',
              'user-agent': 'pocket-comms',
              ...headersOf(host, Redacted.value(token)),
            },
          });
          const text = await response.text();
          let body: unknown;
          try {
            body = text === '' ? undefined : (JSON.parse(text) as unknown);
          } catch {
            body = undefined;
          }
          return { status: response.status, body };
        },
        catch: () => refuse(`${name} cannot be reached at ${address.server}.`),
      }).pipe(
        Effect.timeoutOrElse({
          duration: timeout,
          orElse: () => Effect.fail(refuse(`${name} did not answer in time at ${address.server}.`)),
        }),
      );
    const decode = <S extends Schema.Top & { readonly DecodingServices: never }>(
      schema: S,
      answer: Answer,
    ) =>
      Schema.decodeUnknownEffect(schema)(answer.body).pipe(
        Effect.mapError(() =>
          refuse(`${name} at ${address.server} answered in a form it should not.`),
        ),
      );

    const userAnswer = yield* get('/user');
    if (userAnswer.status === 401 || userAnswer.status === 403) {
      return yield* refuse(`${name} refused the token.`);
    }
    if (userAnswer.status !== 200) {
      return yield* refuse(
        `${name} at ${address.server} answered ${userAnswer.status} for the token's user. Check that the URL is a ${name} repository.`,
      );
    }
    const user: GitHostUser = yield* host === 'gitea'
      ? Effect.map(decode(GiteaUser, userAnswer), (u) => ({
          id: u.id,
          login: u.login,
          name: nonEmpty(u.full_name),
          email: nonEmpty(u.email),
        }))
      : host === 'github'
        ? Effect.map(decode(GitHubUser, userAnswer), (u) => ({
            id: u.id,
            login: u.login,
            name: nonEmpty(u.name),
            email: nonEmpty(u.email),
          }))
        : Effect.map(decode(GitLabUser, userAnswer), (u) => ({
            id: u.id,
            login: u.username,
            name: nonEmpty(u.name),
            email: nonEmpty(u.commit_email) ?? nonEmpty(u.public_email) ?? nonEmpty(u.email),
          }));

    const repositoryPath =
      host === 'gitlab'
        ? `/projects/${encodeURIComponent(address.path)}`
        : `/repos/${address.path.split('/').map(encodeURIComponent).join('/')}`;
    const repository = yield* get(repositoryPath);
    if (repository.status === 404 || repository.status === 403) {
      return yield* refuse(
        `The repository ${address.path} was not found on ${address.serverHost}, or the token cannot see it.`,
      );
    }
    if (repository.status === 401) return yield* refuse(`${name} refused the token.`);
    if (repository.status !== 200) {
      return yield* refuse(
        `${name} at ${address.server} answered ${repository.status} for the repository ${address.path}.`,
      );
    }
    const mayPush =
      host === 'gitlab'
        ? yield* Effect.map(decode(GitLabProject, repository), (project) => {
            const level = Math.max(
              project.permissions?.project_access?.access_level ?? 0,
              project.permissions?.group_access?.access_level ?? 0,
            );
            return level >= GITLAB_DEVELOPER;
          })
        : yield* Effect.map(
            decode(PushPermission, repository),
            (found) => found.permissions?.push === true,
          );
    if (!mayPush) {
      return yield* refuse(
        `${name} refused the token: it has no write access to ${address.path}. ${HINTS[host]}`,
      );
    }
    return user;
  });
