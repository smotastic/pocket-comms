import type { ForgeRepository } from '@pocket-comms/comms-domain';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import { botError, pathOf, type BotBackend, type BotUser } from './backend.js';

// The mission bot on Gitea (spec 035, ADR 0019): Gitea's REST API with the bot's own token, at
// the Gitea of the `tea` login for the repository's host (spec 067). It stays on the API rather
// than `tea`, which takes a token only from its config file. The token travels only in the
// `Authorization` header, and a redirect is not followed.

const FORGE = 'Gitea';
const PAGE_SIZE = 50;
const MAX_LABEL_PAGES = 10;

const Label = Schema.Struct({ id: Schema.Number, name: Schema.String });
const decodeLabels = Schema.decodeUnknownEffect(Schema.Array(Label));
const decodeLabel = Schema.decodeUnknownEffect(Label);
const decodeTag = Schema.decodeUnknownEffect(
  Schema.Struct({ commit: Schema.Struct({ sha: Schema.String }) }),
);
const decodeNumber = Schema.decodeUnknownEffect(Schema.Struct({ number: Schema.Number }));
const decodeUser = Schema.decodeUnknownEffect(
  Schema.Struct({ login: Schema.String, email: Schema.optional(Schema.String) }),
);
const decodeRepository = Schema.decodeUnknownEffect(
  Schema.Struct({
    permissions: Schema.optional(Schema.Struct({ push: Schema.optional(Schema.Boolean) })),
  }),
);

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export const giteaBackend = (
  url: string,
  token: Redacted.Redacted<string>,
  timeout: Duration.Input,
): BotBackend => {
  const base = url.replace(/\/+$/u, '');
  const server = new URL(base);
  const fail = botError;
  const repositoryPath = (repository: ForgeRepository) => `/repos/${pathOf(repository)}`;

  /** One request as the bot, whatever Gitea answers. */
  const request = (method: Method, path: string, body?: unknown) =>
    Effect.tryPromise({
      // A redirect is not followed, so the token is never sent to another address.
      try: (signal) =>
        fetch(`${base}/api/v1${path}`, {
          method,
          signal,
          redirect: 'manual',
          headers: {
            accept: 'application/json',
            authorization: `token ${Redacted.value(token)}`,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      catch: () => fail(`Gitea cannot be reached at ${base}.`),
    }).pipe(
      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () => Effect.fail(fail(`Gitea did not answer in time at ${base}.`)),
      }),
    );

  const refused = (status: number) => fail(`Gitea refused the mission bot's token (${status}).`);

  /** One request as the bot; a `404` is `undefined`, so the caller names what was missing. */
  const send = (method: Method, path: string, body?: unknown) =>
    Effect.gen(function* () {
      const response = yield* request(method, path, body);
      if (response.status === 404) return undefined;
      if (response.status === 401 || response.status === 403)
        return yield* refused(response.status);
      if (!response.ok) return yield* fail(`Gitea answered ${response.status}.`);
      return response;
    });

  const json = (response: Response) =>
    Effect.tryPromise({
      try: () => response.json() as Promise<unknown>,
      catch: () => fail('Gitea answered in an unknown shape.'),
    });
  const shape = () => fail('Gitea answered in an unknown shape.');
  const drop = (response: Response | undefined) =>
    Effect.promise(() => response?.body?.cancel() ?? Promise.resolve());
  const missingRepository = (repository: ForgeRepository) =>
    fail(`Gitea has no repository ${repository.owner}/${repository.name} for the mission bot.`);

  const labelList = (repository: ForgeRepository) =>
    Effect.gen(function* () {
      const all: Array<typeof Label.Type> = [];
      for (let page = 1; page <= MAX_LABEL_PAGES; page += 1) {
        const answer = yield* send(
          'GET',
          `${repositoryPath(repository)}/labels?limit=${PAGE_SIZE}&page=${page}`,
        );
        if (answer === undefined) return yield* missingRepository(repository);
        const list = yield* json(answer).pipe(
          Effect.flatMap((body) => decodeLabels(body).pipe(Effect.mapError(shape))),
        );
        all.push(...list);
        if (list.length < PAGE_SIZE) break;
      }
      return all;
    });

  /** The id of the label named `name`; Gitea adds and removes labels by id. */
  const labelId = (repository: ForgeRepository, name: string) =>
    Effect.gen(function* () {
      const found = (yield* labelList(repository)).find((label) => label.name === name);
      if (found === undefined) return yield* fail(`Gitea has no label ${name}.`);
      return found.id;
    });

  /**
   * Whether the token may write the repository's issues. Gitea checks a token's scope and the
   * user's permission before it reads the body, so a new label with an empty body is refused with
   * 403 without `write:issue` (Gitea names the scope in it), and otherwise as invalid (422).
   * Nothing is written either way.
   */
  const canWriteIssues = (repository: ForgeRepository) =>
    request('POST', `${repositoryPath(repository)}/labels`, {}).pipe(
      Effect.tap(drop),
      Effect.flatMap((answer) => {
        if (answer.status === 400 || answer.status === 422) return Effect.succeed(true);
        if (answer.status === 403 || answer.status === 404) return Effect.succeed(false);
        return Effect.fail(
          answer.status === 401 ? refused(401) : fail(`Gitea answered ${answer.status}.`),
        );
      }),
    );

  const user: BotBackend['user'] = Effect.gen(function* () {
    const answer = yield* send('GET', '/user');
    if (answer === undefined) return yield* fail('Gitea does not know the mission bot.');
    const found = yield* json(answer).pipe(
      Effect.flatMap((body) => decodeUser(body).pipe(Effect.mapError(shape))),
    );
    return {
      login: found.login,
      email: found.email ?? `${found.login}@noreply.${server.hostname}`,
    } satisfies BotUser;
  });

  const access: BotBackend['access'] = (repository) =>
    Effect.gen(function* () {
      const answer = yield* send('GET', repositoryPath(repository));
      if (answer === undefined) return { canPush: false, canWriteIssues: false };
      const read = yield* json(answer).pipe(
        Effect.flatMap((body) => decodeRepository(body).pipe(Effect.mapError(shape))),
      );
      // Without push the check fails anyway, and the probe is not needed.
      if (read.permissions?.push !== true) return { canPush: false, canWriteIssues: false };
      return { canPush: true, canWriteIssues: yield* canWriteIssues(repository) };
    });

  const createLabel: BotBackend['createLabel'] = (repository, name, style) =>
    Effect.gen(function* () {
      const created = yield* send('POST', `${repositoryPath(repository)}/labels`, {
        name,
        ...style,
      });
      if (created === undefined) return yield* missingRepository(repository);
      yield* json(created).pipe(
        Effect.flatMap((body) => decodeLabel(body).pipe(Effect.mapError(shape))),
      );
    });

  const addLabel: BotBackend['addLabel'] = (repository, number, name) =>
    Effect.gen(function* () {
      const id = yield* labelId(repository, name);
      const answer = yield* send('POST', `${repositoryPath(repository)}/issues/${number}/labels`, {
        labels: [id],
      });
      if (answer === undefined) return yield* fail(`Gitea has no issue #${number}.`);
      yield* drop(answer);
    });

  const removeLabel: BotBackend['removeLabel'] = (repository, number, name) =>
    Effect.gen(function* () {
      const found = (yield* labelList(repository)).find((label) => label.name === name);
      if (found === undefined) return;
      yield* send(
        'DELETE',
        `${repositoryPath(repository)}/issues/${number}/labels/${found.id}`,
      ).pipe(Effect.flatMap(drop));
    });

  const comment: BotBackend['comment'] = (repository, number, body) =>
    send('POST', `${repositoryPath(repository)}/issues/${number}/comments`, { body }).pipe(
      Effect.flatMap((answer) =>
        answer === undefined ? Effect.fail(fail(`Gitea has no issue #${number}.`)) : drop(answer),
      ),
    );

  const openIssue: BotBackend['openIssue'] = (repository, issue) =>
    Effect.gen(function* () {
      const answer = yield* send('POST', `${repositoryPath(repository)}/issues`, issue);
      if (answer === undefined) return yield* missingRepository(repository);
      const created = yield* json(answer).pipe(
        Effect.flatMap((body) => decodeNumber(body).pipe(Effect.mapError(shape))),
      );
      return created.number;
    });

  const closeIssue: BotBackend['closeIssue'] = (repository, number) =>
    Effect.gen(function* () {
      const answer = yield* send('PATCH', `${repositoryPath(repository)}/issues/${number}`, {
        state: 'closed',
      });
      if (answer === undefined) return yield* fail(`Gitea has no issue #${number}.`);
      yield* drop(answer);
    });

  // A tag that exists already is fine when it names the same commit, so a retry pushes nothing.
  const pushTag: BotBackend['pushTag'] = (repository, tag, target) =>
    Effect.gen(function* () {
      const created = yield* request('POST', `${repositoryPath(repository)}/tags`, {
        tag_name: tag,
        target,
        message: `Released by Mission Control (spec 036).`,
      });
      yield* drop(created);
      if (created.ok) return;
      if (created.status === 401 || created.status === 403) return yield* refused(created.status);
      const existing = yield* send(
        'GET',
        `${repositoryPath(repository)}/tags/${encodeURIComponent(tag)}`,
      );
      if (existing === undefined) {
        return yield* fail(`Gitea answered ${created.status} to the tag ${tag}.`);
      }
      const found = yield* json(existing).pipe(
        Effect.flatMap((body) => decodeTag(body).pipe(Effect.mapError(shape))),
      );
      if (found.commit.sha !== target) {
        return yield* fail(`The tag ${tag} exists already on another commit.`);
      }
    });

  return {
    forgeName: FORGE,
    user,
    access,
    labels: (repository) =>
      Effect.map(labelList(repository), (all) => all.map((label) => label.name)),
    createLabel,
    addLabel,
    removeLabel,
    comment,
    openIssue,
    closeIssue,
    pushTag,
    pushUrl: (repository) => `${base}/${pathOf(repository)}.git`,
  };
};
