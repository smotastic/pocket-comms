import type { ForgeRepository } from '@pocket-comms/comms-domain';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type { ApiConnection } from '../forge/api.js';
import {
  botError,
  jsonOf,
  pathOf,
  rawThrough,
  sendThrough,
  type BotBackend,
  type BotUser,
} from './backend.js';

// The mission bot on GitLab (spec 067): GitLab's REST API through `glab api`, with the bot's
// token in the environment of each command (`GITLAB_TOKEN`), so `glab` never uses the owner's
// login. A project is named by its full path, groups included; labels are set by name.

const FORGE = 'GitLab';
const PAGE_SIZE = 100;
const MAX_LABEL_PAGES = 10;
/** GitLab's access levels: a Developer may push, a Reporter may label and comment on issues. */
const DEVELOPER = 30;
const REPORTER = 20;

const NullableString = Schema.optional(Schema.NullOr(Schema.String));
const User = Schema.Struct({
  id: Schema.Number,
  username: Schema.String,
  commit_email: NullableString,
  public_email: NullableString,
  email: NullableString,
});
const Access = Schema.optional(
  Schema.NullOr(Schema.Struct({ access_level: Schema.optional(Schema.Number) })),
);
const Project = Schema.Struct({
  permissions: Schema.optional(
    Schema.NullOr(Schema.Struct({ project_access: Access, group_access: Access })),
  ),
});
const Labels = Schema.Array(Schema.Struct({ name: Schema.String }));
const Created = Schema.Struct({ iid: Schema.Number });
const Tag = Schema.Struct({ commit: Schema.Struct({ id: Schema.String }) });

const decodeCreated = Schema.decodeUnknownEffect(Created);
const decodeLabels = Schema.decodeUnknownEffect(Labels);
const decodeProject = Schema.decodeUnknownEffect(Project);
const decodeTag = Schema.decodeUnknownEffect(Tag);
const decodeUser = Schema.decodeUnknownEffect(User);

const decoded =
  <A>(decode: (value: unknown) => Effect.Effect<A, Schema.SchemaError>) =>
  (value: unknown) =>
    decode(value).pipe(Effect.mapError(() => botError(`${FORGE} answered in an unknown shape.`)));

const nonEmpty = (value: string | null | undefined) =>
  value === undefined || value === null || value === '' ? undefined : value;

/** The address GitLab gives commits of a user who keeps their email private. */
export const gitlabNoReply = (
  host: string,
  user: { readonly id: number; readonly username: string },
) => `${user.id}-${user.username}@users.noreply.${host}`;

export const gitlabBackend = (
  host: string,
  api: ApiConnection,
  deadline: Duration.Input,
): BotBackend => {
  const send = sendThrough(api, FORGE, deadline);
  const raw = rawThrough(api, FORGE, deadline);
  const project = ({ owner, name }: ForgeRepository) =>
    `projects/${encodeURIComponent(`${owner}/${name}`)}`;
  const body = <A>(
    answer: { readonly body: Buffer },
    decode: (value: unknown) => Effect.Effect<A, Schema.SchemaError>,
  ) => Effect.flatMap(jsonOf(answer.body, FORGE), decoded(decode));
  const missing = (what: string) => botError(`${FORGE} has no ${what} for the mission bot.`);
  const done = (what: string) => (answer: unknown) =>
    answer === undefined ? Effect.fail(missing(what)) : Effect.void;

  const user: BotBackend['user'] = Effect.gen(function* () {
    const answer = yield* send('GET', 'user');
    if (answer === undefined) return yield* botError(`${FORGE} does not know the mission bot.`);
    const found = yield* body(answer, decodeUser);
    return {
      login: found.username,
      email:
        nonEmpty(found.commit_email) ??
        nonEmpty(found.public_email) ??
        nonEmpty(found.email) ??
        gitlabNoReply(host, found),
    } satisfies BotUser;
  });

  const access: BotBackend['access'] = (repository) =>
    Effect.gen(function* () {
      const answer = yield* send('GET', project(repository));
      if (answer === undefined) return { canPush: false, canWriteIssues: false };
      const found = yield* body(answer, decodeProject);
      const level = Math.max(
        found.permissions?.project_access?.access_level ?? 0,
        found.permissions?.group_access?.access_level ?? 0,
      );
      return { canPush: level >= DEVELOPER, canWriteIssues: level >= REPORTER };
    });

  const labels: BotBackend['labels'] = (repository) =>
    Effect.gen(function* () {
      const all: Array<string> = [];
      for (let page = 1; page <= MAX_LABEL_PAGES; page += 1) {
        const answer = yield* send(
          'GET',
          `${project(repository)}/labels?per_page=${PAGE_SIZE}&page=${page}`,
        );
        if (answer === undefined)
          return yield* missing(`project ${repository.owner}/${repository.name}`);
        const list = yield* body(answer, decodeLabels);
        all.push(...list.map((label) => label.name));
        if (list.length < PAGE_SIZE) break;
      }
      return all;
    });

  const createLabel: BotBackend['createLabel'] = (repository, name, style) =>
    send('POST', `${project(repository)}/labels`, {
      name,
      color: style.color.startsWith('#') ? style.color : `#${style.color}`,
      description: style.description,
    }).pipe(Effect.asVoid);

  const issue = (repository: ForgeRepository, number: number) =>
    `${project(repository)}/issues/${number}`;

  const addLabel: BotBackend['addLabel'] = (repository, number, name) =>
    Effect.flatMap(
      send('PUT', issue(repository, number), { add_labels: name }),
      done(`issue #${number}`),
    );

  const removeLabel: BotBackend['removeLabel'] = (repository, number, name) =>
    send('PUT', issue(repository, number), { remove_labels: name }).pipe(Effect.asVoid);

  const comment: BotBackend['comment'] = (repository, number, text) =>
    Effect.flatMap(
      send('POST', `${issue(repository, number)}/notes`, { body: text }),
      done(`issue #${number}`),
    );

  const openIssue: BotBackend['openIssue'] = (repository, created) =>
    Effect.gen(function* () {
      const answer = yield* send('POST', `${project(repository)}/issues`, {
        title: created.title,
        description: created.body,
      });
      if (answer === undefined)
        return yield* missing(`project ${repository.owner}/${repository.name}`);
      return (yield* body(answer, decodeCreated)).iid;
    });

  const closeIssue: BotBackend['closeIssue'] = (repository, number) =>
    Effect.flatMap(
      send('PUT', issue(repository, number), { state_event: 'close' }),
      done(`issue #${number}`),
    );

  const pushTag: BotBackend['pushTag'] = (repository, tag, target) =>
    Effect.gen(function* () {
      const created = yield* raw('POST', `${project(repository)}/repository/tags`, {
        tag_name: tag,
        ref: target,
        message: 'Released by Mission Control (spec 036).',
      });
      if (created.status < 300) return;
      if (created.status === 401 || created.status === 403) {
        return yield* botError(`${FORGE} refused the mission bot's token (${created.status}).`);
      }
      const existing = yield* send(
        'GET',
        `${project(repository)}/repository/tags/${encodeURIComponent(tag)}`,
      );
      if (existing === undefined) {
        return yield* botError(`${FORGE} answered ${created.status} to the tag ${tag}.`);
      }
      if ((yield* body(existing, decodeTag)).commit.id !== target) {
        return yield* botError(`The tag ${tag} exists already on another commit.`);
      }
    });

  return {
    forgeName: FORGE,
    user,
    access,
    labels,
    createLabel,
    addLabel,
    removeLabel,
    comment,
    openIssue,
    closeIssue,
    pushTag,
    pushUrl: (repository) => `https://${host}/${pathOf(repository)}.git`,
  };
};
