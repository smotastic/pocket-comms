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

// The mission bot on GitHub (spec 067): GitHub's REST API through `gh api`, with the bot's token
// in the environment of each command (`GH_TOKEN`, `GH_ENTERPRISE_TOKEN`), so `gh` never uses the
// owner's login. Labels are added and removed by name; a tag is a lightweight tag made as a ref.

const FORGE = 'GitHub';
const PAGE_SIZE = 100;
const MAX_LABEL_PAGES = 10;

const User = Schema.Struct({
  id: Schema.Number,
  login: Schema.String,
  email: Schema.optional(Schema.NullOr(Schema.String)),
});
const Repository = Schema.Struct({
  permissions: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        push: Schema.optional(Schema.Boolean),
        triage: Schema.optional(Schema.Boolean),
      }),
    ),
  ),
});
const Labels = Schema.Array(Schema.Struct({ name: Schema.String }));
const Created = Schema.Struct({ number: Schema.Number });
const Ref = Schema.Struct({
  object: Schema.Struct({ sha: Schema.String, type: Schema.String }),
});
const TagObject = Schema.Struct({ object: Schema.Struct({ sha: Schema.String }) });

const decodeCreated = Schema.decodeUnknownEffect(Created);
const decodeLabels = Schema.decodeUnknownEffect(Labels);
const decodeRef = Schema.decodeUnknownEffect(Ref);
const decodeRepository = Schema.decodeUnknownEffect(Repository);
const decodeTagObject = Schema.decodeUnknownEffect(TagObject);
const decodeUser = Schema.decodeUnknownEffect(User);

const decoded =
  <A>(decode: (value: unknown) => Effect.Effect<A, Schema.SchemaError>) =>
  (value: unknown) =>
    decode(value).pipe(Effect.mapError(() => botError(`${FORGE} answered in an unknown shape.`)));

/** The no-reply address GitHub gives a user who keeps their email private. */
export const githubNoReply = (
  host: string,
  user: { readonly id: number; readonly login: string },
) => `${user.id}+${user.login}@users.noreply.${host === 'github.com' ? 'github.com' : host}`;

export const githubBackend = (
  host: string,
  api: ApiConnection,
  deadline: Duration.Input,
): BotBackend => {
  const send = sendThrough(api, FORGE, deadline);
  const raw = rawThrough(api, FORGE, deadline);
  const repos = (repository: ForgeRepository) => `repos/${pathOf(repository)}`;
  const body = <A>(
    answer: { readonly body: Buffer },
    decode: (value: unknown) => Effect.Effect<A, Schema.SchemaError>,
  ) => Effect.flatMap(jsonOf(answer.body, FORGE), decoded(decode));
  const missing = (what: string) => botError(`${FORGE} has no ${what} for the mission bot.`);

  const user: BotBackend['user'] = Effect.gen(function* () {
    const answer = yield* send('GET', 'user');
    if (answer === undefined) return yield* botError(`${FORGE} does not know the mission bot.`);
    const found = yield* body(answer, decodeUser);
    return {
      login: found.login,
      email: found.email ?? githubNoReply(host, found),
    } satisfies BotUser;
  });

  const access: BotBackend['access'] = (repository) =>
    Effect.gen(function* () {
      const answer = yield* send('GET', repos(repository));
      if (answer === undefined) return { canPush: false, canWriteIssues: false };
      const found = yield* body(answer, decodeRepository);
      const push = found.permissions?.push === true;
      return { canPush: push, canWriteIssues: push || found.permissions?.triage === true };
    });

  const labels: BotBackend['labels'] = (repository) =>
    Effect.gen(function* () {
      const all: Array<string> = [];
      for (let page = 1; page <= MAX_LABEL_PAGES; page += 1) {
        const answer = yield* send(
          'GET',
          `${repos(repository)}/labels?per_page=${PAGE_SIZE}&page=${page}`,
        );
        if (answer === undefined)
          return yield* missing(`repository ${repository.owner}/${repository.name}`);
        const list = yield* body(answer, decodeLabels);
        all.push(...list.map((label) => label.name));
        if (list.length < PAGE_SIZE) break;
      }
      return all;
    });

  const createLabel: BotBackend['createLabel'] = (repository, name, style) =>
    send('POST', `${repos(repository)}/labels`, {
      name,
      color: style.color.replace(/^#/u, ''),
      description: style.description,
    }).pipe(Effect.asVoid);

  const addLabel: BotBackend['addLabel'] = (repository, number, name) =>
    Effect.flatMap(
      send('POST', `${repos(repository)}/issues/${number}/labels`, { labels: [name] }),
      (answer) => (answer === undefined ? Effect.fail(missing(`issue #${number}`)) : Effect.void),
    );

  const removeLabel: BotBackend['removeLabel'] = (repository, number, name) =>
    send('DELETE', `${repos(repository)}/issues/${number}/labels/${encodeURIComponent(name)}`).pipe(
      Effect.asVoid,
    );

  const comment: BotBackend['comment'] = (repository, number, text) =>
    Effect.flatMap(
      send('POST', `${repos(repository)}/issues/${number}/comments`, { body: text }),
      (answer) => (answer === undefined ? Effect.fail(missing(`issue #${number}`)) : Effect.void),
    );

  const openIssue: BotBackend['openIssue'] = (repository, issue) =>
    Effect.gen(function* () {
      const answer = yield* send('POST', `${repos(repository)}/issues`, issue);
      if (answer === undefined)
        return yield* missing(`repository ${repository.owner}/${repository.name}`);
      return (yield* body(answer, decodeCreated)).number;
    });

  const closeIssue: BotBackend['closeIssue'] = (repository, number) =>
    Effect.flatMap(
      send('PATCH', `${repos(repository)}/issues/${number}`, { state: 'closed' }),
      (answer) => (answer === undefined ? Effect.fail(missing(`issue #${number}`)) : Effect.void),
    );

  /** The commit a tag names, through an annotated tag's object when it is one. */
  const taggedCommit = (repository: ForgeRepository, tag: string) =>
    Effect.gen(function* () {
      const answer = yield* send(
        'GET',
        `${repos(repository)}/git/ref/tags/${encodeURIComponent(tag)}`,
      );
      if (answer === undefined) return undefined;
      const ref = yield* body(answer, decodeRef);
      if (ref.object.type !== 'tag') return ref.object.sha;
      const annotated = yield* send('GET', `${repos(repository)}/git/tags/${ref.object.sha}`);
      return annotated === undefined
        ? undefined
        : (yield* body(annotated, decodeTagObject)).object.sha;
    });

  const pushTag: BotBackend['pushTag'] = (repository, tag, target) =>
    Effect.gen(function* () {
      const created = yield* raw('POST', `${repos(repository)}/git/refs`, {
        ref: `refs/tags/${tag}`,
        sha: target,
      });
      if (created.status < 300) return;
      if (created.status === 401 || created.status === 403) {
        return yield* botError(`${FORGE} refused the mission bot's token (${created.status}).`);
      }
      const commit = yield* taggedCommit(repository, tag);
      if (commit === undefined) {
        return yield* botError(`${FORGE} answered ${created.status} to the tag ${tag}.`);
      }
      if (commit !== target)
        return yield* botError(`The tag ${tag} exists already on another commit.`);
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
