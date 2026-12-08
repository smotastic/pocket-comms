import { MissionBotError, MissionBotOutbound } from '@pocket-comms/comms-application';
import {
  IN_PROGRESS_LABEL,
  IN_PROGRESS_LABEL_STYLE,
  isInProgressLabel,
  LANE_LABEL_STYLE,
  laneLabel,
  LANES,
  type BotFacts,
  type RepositoryName,
  type Lane,
} from '@pocket-comms/comms-domain';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gitEnvironment } from '../repositories/git.js';

// The mission bot (spec 035, ADR 0019): Gitea's REST API with the bot's own token, and git's
// config of a mission's worktree. On Gitea it writes only labels and comments on issues. In git it
// writes the repository's `extensions.worktreeConfig` once, and everything else with
// `config --worktree`, so the owner's checkout and other worktrees keep their identity. The token
// travels in the `Authorization` header and in the credential file (mode 600) the worktree's git
// reads, and nowhere else.

export interface MissionBotOptions {
  /**
   * The Gitea server the bot works on, such as `http://localhost:3000`, and the bot's token for
   * it, read at each use (spec 067); none means missions are not set up.
   */
  readonly target: () => Option.Option<BotTarget>;
  /** The server's state folder; the credential file goes in its `mission` folder. */
  readonly stateDir: string;
  /** The Claude settings file of a mission's agent, as the server ships it. */
  readonly settingsPath: string;
  /**
   * The command, word by word, of the status line that reports Claude's usage limits (spec 038).
   * When set, the layer writes the mission settings with it to the `mission` folder and gives
   * Claude those.
   */
  readonly statusLine?: ReadonlyArray<string> | undefined;
  /** How long one request may take. Default 10 seconds. */
  readonly timeout?: Duration.Input;
}

/** Where the mission bot works: a Gitea server and the bot's token for its host. */
export interface BotTarget {
  readonly url: string;
  readonly token: Redacted.Redacted<string>;
}

const PAGE_SIZE = 50;
const MAX_LABEL_PAGES = 10;
const NO_TOKEN =
  'Missions have no bot token: set the mission bot token of the forge host in Settings.';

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

const runGit = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.callback<void, MissionBotError>((resume) => {
    const child = execFile(
      'git',
      [...args],
      { cwd, timeout: 10_000, env: gitEnvironment(process.env) },
      (error, _stdout, stderr) => {
        resume(
          error === null
            ? Effect.void
            : Effect.fail(
                new MissionBotError({
                  reason: `git ${args.slice(0, 2).join(' ')} failed: ${(stderr || error.message).trim()}`,
                }),
              ),
        );
      },
    );
    return Effect.sync(() => void child.kill());
  });

/** A word as one shell word. */
const shellWord = (path: string) => `'${path.replaceAll("'", `'\\''`)}'`;

/**
 * The mission settings with the usage status line (spec 038), written to the state folder's
 * `mission` folder; the shipped file when they cannot be written.
 */
export const missionSettings = (
  shipped: string,
  stateDir: string,
  statusLine: ReadonlyArray<string>,
) =>
  Effect.tryPromise(async () => {
    const settings: unknown = JSON.parse(await readFile(shipped, 'utf-8'));
    const folder = join(stateDir, 'mission');
    const path = join(folder, 'claude-settings.json');
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await writeFile(
      path,
      `${JSON.stringify(
        {
          ...(typeof settings === 'object' && settings !== null ? settings : {}),
          statusLine: {
            type: 'command',
            command: statusLine.map(shellWord).join(' '),
            padding: 0,
          },
        },
        undefined,
        2,
      )}\n`,
      { encoding: 'utf-8', mode: 0o600 },
    );
    return path;
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning('The mission settings with the status line cannot be written').pipe(
        Effect.annotateLogs({ error: String(error.cause) }),
        Effect.as(shipped),
      ),
    ),
  );

export const layer = (options: MissionBotOptions) =>
  Layer.effect(
    MissionBotOutbound,
    Effect.map(
      options.statusLine === undefined
        ? Effect.succeed(options.settingsPath)
        : missionSettings(options.settingsPath, options.stateDir, options.statusLine),
      (settingsPath) => makeBot({ ...options, settingsPath }),
    ),
  );

const makeBot = ({ target, stateDir, settingsPath, timeout = '10 seconds' }: MissionBotOptions) => {
  /** The bot's target now; settings saved in the app apply at the next call. */
  const current = Effect.suspend(() =>
    Option.match(target(), {
      onNone: () => Effect.fail(fail(NO_TOKEN)),
      onSome: ({ url, token }) => Effect.succeed({ base: url.replace(/\/+$/u, ''), token }),
    }),
  );
  const fail = (reason: string) => new MissionBotError({ reason });
  const repositoryPath = ({ owner, name }: RepositoryName) =>
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

  /** One request as the bot, whatever Gitea answers. */
  const request = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown) =>
    Effect.gen(function* () {
      const { base, token } = yield* current;
      return yield* Effect.tryPromise({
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
    });

  const refused = (status: number) => fail(`Gitea refused the mission bot's token (${status}).`);

  /** One request as the bot; a `404` is `undefined`, so the caller names what was missing. */
  const send = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown) =>
    Effect.gen(function* () {
      const response = yield* request(method, path, body);
      if (response.status === 404) return undefined;
      if (response.status === 401 || response.status === 403) {
        return yield* refused(response.status);
      }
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

  const missingRepository = (repository: RepositoryName) =>
    fail(`Gitea has no repository ${repository.owner}/${repository.name} for the mission bot.`);

  /** Every label of the repository, up to the page limit. */
  const labels = (repository: RepositoryName) =>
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

  /** The id of the label named `name`, created with `style` when the repository has none. */
  const labelId = (
    repository: RepositoryName,
    name: string,
    style: { readonly color: string; readonly description: string },
    matches: (label: string) => boolean = (label) => label === name,
  ) =>
    Effect.gen(function* () {
      const found = (yield* labels(repository)).find((label) => matches(label.name));
      if (found !== undefined) return found.id;
      const created = yield* send('POST', `${repositoryPath(repository)}/labels`, {
        name,
        ...style,
      });
      if (created === undefined) return yield* missingRepository(repository);
      const label = yield* json(created).pipe(
        Effect.flatMap((body) => decodeLabel(body).pipe(Effect.mapError(shape))),
      );
      return label.id;
    });

  const addLabel = (repository: RepositoryName, number: number, id: number) =>
    send('POST', `${repositoryPath(repository)}/issues/${number}/labels`, { labels: [id] }).pipe(
      Effect.flatMap((answer) =>
        answer === undefined ? Effect.fail(fail(`Gitea has no issue #${number}.`)) : drop(answer),
      ),
    );

  const removeLabel = (repository: RepositoryName, number: number, id: number) =>
    send('DELETE', `${repositoryPath(repository)}/issues/${number}/labels/${id}`).pipe(
      Effect.flatMap(drop),
    );

  /**
   * Whether the token may write the repository's issues. Gitea checks a token's scope and the
   * user's permission before it reads the body, so a new label with an empty body is refused with
   * 403 without `write:issue` (Gitea names the scope in it), and otherwise as invalid (422).
   * Nothing is written either way.
   */
  const canWriteIssues = (repository: RepositoryName) =>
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

  const facts = (repository: RepositoryName): Effect.Effect<BotFacts> =>
    Option.isNone(target())
      ? Effect.succeed({ _tag: 'NoToken' })
      : send('GET', repositoryPath(repository)).pipe(
          Effect.flatMap((answer) =>
            answer === undefined
              ? Effect.succeed<BotFacts>({ _tag: 'Read', canPush: false, canWriteIssues: false })
              : json(answer).pipe(
                  Effect.flatMap((body) => decodeRepository(body).pipe(Effect.mapError(shape))),
                  Effect.flatMap((read) =>
                    // Without push the check fails anyway, and the probe is not needed.
                    read.permissions?.push === true
                      ? canWriteIssues(repository).pipe(
                          Effect.map(
                            (issues): BotFacts => ({
                              _tag: 'Read',
                              canPush: true,
                              canWriteIssues: issues,
                            }),
                          ),
                        )
                      : Effect.succeed<BotFacts>({
                          _tag: 'Read',
                          canPush: false,
                          canWriteIssues: false,
                        }),
                  ),
                ),
          ),
          Effect.catch((error) =>
            Effect.succeed<BotFacts>({ _tag: 'Unreadable', reason: error.reason }),
          ),
          Effect.withSpan('MissionBot.facts'),
        );

  const setLane = (repository: RepositoryName, number: number, lane: Lane) =>
    Effect.gen(function* () {
      const all = yield* labels(repository);
      for (const other of LANES.filter((each) => each !== lane)) {
        const found = all.find((label) => label.name === laneLabel(other));
        if (found !== undefined) yield* removeLabel(repository, number, found.id);
      }
      const id = yield* labelId(repository, laneLabel(lane), LANE_LABEL_STYLE);
      yield* addLabel(repository, number, id);
    }).pipe(Effect.withSpan('MissionBot.setLane'));

  const relabel = (
    repository: RepositoryName,
    number: number,
    add: string,
    style: { readonly color: string; readonly description: string },
    remove: ReadonlyArray<string>,
  ) =>
    Effect.gen(function* () {
      const all = yield* labels(repository);
      for (const name of remove.filter((each) => each !== add)) {
        const found = all.find((label) => label.name === name);
        if (found !== undefined) yield* removeLabel(repository, number, found.id);
      }
      const id = yield* labelId(repository, add, style);
      yield* addLabel(repository, number, id);
    }).pipe(Effect.withSpan('MissionBot.relabel'));

  const markInProgress = (repository: RepositoryName, number: number) =>
    labelId(repository, IN_PROGRESS_LABEL, IN_PROGRESS_LABEL_STYLE, isInProgressLabel).pipe(
      Effect.flatMap((id) => addLabel(repository, number, id)),
      Effect.withSpan('MissionBot.markInProgress'),
    );

  const unmarkInProgress = (repository: RepositoryName, number: number) =>
    labels(repository).pipe(
      Effect.flatMap((all) =>
        Effect.forEach(
          all.filter((label) => isInProgressLabel(label.name)),
          (label) => removeLabel(repository, number, label.id),
          { discard: true },
        ),
      ),
      Effect.withSpan('MissionBot.unmarkInProgress'),
    );

  const comment = (repository: RepositoryName, number: number, body: string) =>
    send('POST', `${repositoryPath(repository)}/issues/${number}/comments`, { body }).pipe(
      Effect.flatMap((answer) =>
        answer === undefined ? Effect.fail(fail(`Gitea has no issue #${number}.`)) : drop(answer),
      ),
      Effect.withSpan('MissionBot.comment'),
    );

  // A tag that exists already is fine when it names the same commit, so a retry pushes nothing.
  const pushTag = (repository: RepositoryName, tag: string, target: string) =>
    Effect.gen(function* () {
      yield* current;
      const created = yield* request('POST', `${repositoryPath(repository)}/tags`, {
        tag_name: tag,
        target,
        message: `Released by Mission Control (spec 036).`,
      });
      yield* drop(created);
      if (created.ok) return;
      if (created.status === 401 || created.status === 403) {
        return yield* fail(`Gitea refused the mission bot's token (${created.status}).`);
      }
      const existing = yield* send(
        'GET',
        `${repositoryPath(repository)}/tags/${encodeURIComponent(tag)}`,
      );
      if (existing === undefined)
        return yield* fail(`Gitea answered ${created.status} to the tag ${tag}.`);
      const found = yield* json(existing).pipe(
        Effect.flatMap((body) => decodeTag(body).pipe(Effect.mapError(shape))),
      );
      if (found.commit.sha !== target) {
        return yield* fail(`The tag ${tag} exists already on another commit.`);
      }
    }).pipe(Effect.withSpan('MissionBot.pushTag'));

  const openIssue = (
    repository: RepositoryName,
    issue: { readonly title: string; readonly body: string },
  ) =>
    Effect.gen(function* () {
      const answer = yield* send('POST', `${repositoryPath(repository)}/issues`, issue);
      if (answer === undefined) return yield* missingRepository(repository);
      const created = yield* json(answer).pipe(
        Effect.flatMap((body) => decodeNumber(body).pipe(Effect.mapError(shape))),
      );
      return created.number;
    }).pipe(Effect.withSpan('MissionBot.openIssue'));

  const closeIssue = (repository: RepositoryName, number: number, body: string) =>
    Effect.gen(function* () {
      yield* comment(repository, number, body);
      const answer = yield* send('PATCH', `${repositoryPath(repository)}/issues/${number}`, {
        state: 'closed',
      });
      if (answer === undefined) return yield* fail(`Gitea has no issue #${number}.`);
      yield* drop(answer);
    }).pipe(Effect.withSpan('MissionBot.closeIssue'));

  const prepareWorktree = (path: string, repository: RepositoryName) =>
    Effect.gen(function* () {
      const { base, token } = yield* current;
      const answer = yield* send('GET', '/user');
      if (answer === undefined) return yield* fail('Gitea does not know the mission bot.');
      const user = yield* json(answer).pipe(
        Effect.flatMap((body) => decodeUser(body).pipe(Effect.mapError(shape))),
      );
      const server = new URL(base);
      const folder = join(stateDir, 'mission');
      const credentials = join(folder, 'git-credentials');
      yield* Effect.tryPromise({
        try: async () => {
          await mkdir(folder, { recursive: true, mode: 0o700 });
          const login = encodeURIComponent(user.login);
          const secret = encodeURIComponent(Redacted.value(token));
          await writeFile(credentials, `${server.protocol}//${login}:${secret}@${server.host}\n`, {
            encoding: 'utf-8',
            mode: 0o600,
          });
        },
        catch: () => fail('The mission credential file cannot be written.'),
      });
      const config = (...args: ReadonlyArray<string>) =>
        runGit(path, ['config', '--worktree', ...args]);
      yield* runGit(path, ['config', 'extensions.worktreeConfig', 'true']);
      yield* config('user.name', user.login);
      yield* config('user.email', user.email ?? `${user.login}@noreply.${server.hostname}`);
      yield* config('commit.gpgsign', 'false');
      yield* config(
        'remote.origin.pushurl',
        `${base}/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}.git`,
      );
      // An empty helper first drops the owner's helpers, such as the keychain, for this worktree.
      yield* config('--replace-all', 'credential.helper', '');
      yield* config('--add', 'credential.helper', `store --file ${credentials}`);
    }).pipe(Effect.withSpan('MissionBot.prepareWorktree'));

  return MissionBotOutbound.of({
    get configured() {
      return Option.isSome(target());
    },
    settingsPath,
    facts,
    setLane,
    markInProgress,
    unmarkInProgress,
    relabel,
    comment,
    prepareWorktree,
    pushTag,
    openIssue,
    closeIssue,
  });
};
