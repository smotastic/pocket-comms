import { MissionBotError, MissionBotOutbound } from '@pocket-comms/comms-application';
import {
  FORGE_NAMES,
  IN_PROGRESS_LABEL,
  IN_PROGRESS_LABEL_STYLE,
  isInProgressLabel,
  LANE_LABEL_STYLE,
  laneLabel,
  LANES,
  type BotFacts,
  type ForgeRepository,
  type Lane,
} from '@pocket-comms/comms-domain';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { apiCli } from '../forge/api.js';
import type { CliRunner } from '../forge/cli.js';
import { gitEnvironment } from '../repositories/git.js';
import { botError, type BotBackend, type LabelStyle } from './backend.js';
import { giteaBackend } from './gitea.js';
import { githubBackend } from './github.js';
import { gitlabBackend } from './gitlab.js';

// The mission bot (spec 035, ADR 0019): the bot's user on each planet's forge host, with that
// host's token (spec 067). Gitea through its REST API, GitHub through `gh api` and GitLab through
// `glab api`, each with the token in that one command's environment. In git it writes the
// repository's `extensions.worktreeConfig` once, and everything else with `config --worktree`, so
// the owner's checkout and other worktrees keep their identity. The token travels in the request
// and in a credential file (mode 600) that only a `get` reads, so git can never change it.

export interface MissionBotOptions {
  /** The bot's token for a forge host, read at each use, so a token saved in Settings applies. */
  readonly tokenFor: (host: string) => Option.Option<Redacted.Redacted<string>>;
  /** Whether the bot has a token for any forge host. */
  readonly anyToken: () => boolean;
  /** The Gitea of the `tea` login for a host, such as `http://localhost:3000`. */
  readonly giteaUrlFor: (host: string) => string | undefined;
  /**
   * The host of a repository kept before spec 067, which has none: the Gitea host the bot works
   * on, the first `tea` login whose host has a token.
   */
  readonly defaultHost: () => string | undefined;
  /** How `gh` and `glab` are run; tests give a fake. */
  readonly run?: CliRunner;
  /** The server's state folder; the credential files go in its `mission` folder. */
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

const makeBot = ({
  tokenFor,
  anyToken,
  giteaUrlFor,
  defaultHost,
  run,
  stateDir,
  settingsPath,
  timeout = '10 seconds',
}: MissionBotOptions) => {
  const hostOf = (repository: ForgeRepository) =>
    repository.host === '' ? (defaultHost() ?? '') : repository.host;
  const noToken = (host: string) =>
    botError(
      host === ''
        ? 'Missions have no bot token: set the mission bot token of the forge host in Settings.'
        : `Missions have no bot token for ${host}: set its mission bot token in Settings, under The forge.`,
    );

  /** The backend of the repository's forge, with the bot's token for its host. */
  const backendOf = (repository: ForgeRepository) =>
    Effect.suspend(
      (): Effect.Effect<
        { backend: BotBackend; host: string; token: Redacted.Redacted<string> },
        MissionBotError
      > => {
        const host = hostOf(repository);
        const token = host === '' ? Option.none() : tokenFor(host);
        if (Option.isNone(token)) return Effect.fail(noToken(host));
        const secret = Redacted.value(token.value);
        switch (repository.host === '' ? 'gitea' : repository.forge) {
          case 'gitea': {
            const url = giteaUrlFor(host);
            return url === undefined
              ? Effect.fail(
                  botError(`tea has no login for ${host}: run tea login add for its Gitea.`),
                )
              : Effect.succeed({
                  backend: giteaBackend(url, token.value, timeout),
                  host,
                  token: token.value,
                });
          }
          case 'github':
            return Effect.succeed({
              backend: githubBackend(
                host,
                apiCli({
                  program: 'gh',
                  forgeName: FORGE_NAMES.github,
                  host,
                  ...(run === undefined ? {} : { run }),
                  env: { GH_TOKEN: secret, GH_ENTERPRISE_TOKEN: secret, GH_HOST: host },
                }),
                timeout,
              ),
              host,
              token: token.value,
            });
          case 'gitlab':
            return Effect.succeed({
              backend: gitlabBackend(
                host,
                apiCli({
                  program: 'glab',
                  forgeName: FORGE_NAMES.gitlab,
                  host,
                  ...(run === undefined ? {} : { run }),
                  env: { GITLAB_TOKEN: secret, GITLAB_HOST: host },
                }),
                timeout,
              ),
              host,
              token: token.value,
            });
        }
      },
    );

  const withBackend =
    <A>(use: (backend: BotBackend) => Effect.Effect<A, MissionBotError>) =>
    (repository: ForgeRepository) =>
      Effect.flatMap(backendOf(repository), ({ backend }) => use(backend));

  /** Makes sure the label exists, creating it with `style`, and answers its name. */
  const ensureLabel = (
    backend: BotBackend,
    repository: ForgeRepository,
    name: string,
    style: LabelStyle,
    existing: ReadonlyArray<string>,
    matches: (label: string) => boolean = (label) => label === name,
  ) =>
    Effect.gen(function* () {
      const found = existing.find(matches);
      if (found !== undefined) return found;
      yield* backend.createLabel(repository, name, style);
      return name;
    });

  const facts = (repository: ForgeRepository): Effect.Effect<BotFacts> => {
    const host = hostOf(repository);
    if (host === '' || Option.isNone(tokenFor(host))) {
      return Effect.succeed<BotFacts>({ _tag: 'NoToken', host });
    }
    return withBackend((backend) => backend.access(repository))(repository).pipe(
      Effect.map((access): BotFacts => ({ _tag: 'Read', ...access })),
      Effect.catch((error) =>
        Effect.succeed<BotFacts>({ _tag: 'Unreadable', reason: error.reason }),
      ),
      Effect.withSpan('MissionBot.facts'),
    );
  };

  const relabel = (
    repository: ForgeRepository,
    number: number,
    add: string,
    style: LabelStyle,
    remove: ReadonlyArray<string>,
  ) =>
    withBackend((backend) =>
      Effect.gen(function* () {
        const all = yield* backend.labels(repository);
        for (const name of remove.filter((each) => each !== add && all.includes(each))) {
          yield* backend.removeLabel(repository, number, name);
        }
        const name = yield* ensureLabel(backend, repository, add, style, all);
        yield* backend.addLabel(repository, number, name);
      }),
    )(repository).pipe(Effect.withSpan('MissionBot.relabel'));

  const setLane = (repository: ForgeRepository, number: number, lane: Lane) =>
    relabel(
      repository,
      number,
      laneLabel(lane),
      LANE_LABEL_STYLE,
      LANES.filter((each) => each !== lane).map(laneLabel),
    ).pipe(Effect.withSpan('MissionBot.setLane'));

  const markInProgress = (repository: ForgeRepository, number: number) =>
    withBackend((backend) =>
      Effect.gen(function* () {
        const all = yield* backend.labels(repository);
        const name = yield* ensureLabel(
          backend,
          repository,
          IN_PROGRESS_LABEL,
          IN_PROGRESS_LABEL_STYLE,
          all,
          isInProgressLabel,
        );
        yield* backend.addLabel(repository, number, name);
      }),
    )(repository).pipe(Effect.withSpan('MissionBot.markInProgress'));

  const unmarkInProgress = (repository: ForgeRepository, number: number) =>
    withBackend((backend) =>
      Effect.flatMap(backend.labels(repository), (all) =>
        Effect.forEach(
          all.filter(isInProgressLabel),
          (name) => backend.removeLabel(repository, number, name),
          { discard: true },
        ),
      ),
    )(repository).pipe(Effect.withSpan('MissionBot.unmarkInProgress'));

  const comment = (repository: ForgeRepository, number: number, body: string) =>
    withBackend((backend) => backend.comment(repository, number, body))(repository).pipe(
      Effect.withSpan('MissionBot.comment'),
    );

  const pushTag = (repository: ForgeRepository, tag: string, target: string) =>
    withBackend((backend) => backend.pushTag(repository, tag, target))(repository).pipe(
      Effect.withSpan('MissionBot.pushTag'),
    );

  const openIssue = (
    repository: ForgeRepository,
    issue: { readonly title: string; readonly body: string },
  ) =>
    withBackend((backend) => backend.openIssue(repository, issue))(repository).pipe(
      Effect.withSpan('MissionBot.openIssue'),
    );

  const closeIssue = (repository: ForgeRepository, number: number, body: string) =>
    withBackend((backend) =>
      Effect.andThen(
        backend.comment(repository, number, body),
        backend.closeIssue(repository, number),
      ),
    )(repository).pipe(Effect.withSpan('MissionBot.closeIssue'));

  const prepareWorktree = (path: string, repository: ForgeRepository) =>
    Effect.gen(function* () {
      const { backend, host, token } = yield* backendOf(repository);
      const user = yield* backend.user;
      const pushUrl = backend.pushUrl(repository);
      const server = new URL(pushUrl);
      const folder = join(stateDir, 'mission', 'credentials');
      // One file per host, read only by a `get`: git's `store` and `erase` never reach it, so a
      // refused push cannot remove the token (the memory core's lesson of spec 056).
      const credentials = join(folder, host);
      yield* Effect.tryPromise({
        try: async () => {
          await mkdir(folder, { recursive: true, mode: 0o700 });
          await writeFile(
            credentials,
            `username=${user.login}\npassword=${Redacted.value(token)}\n`,
            { encoding: 'utf-8', mode: 0o600 },
          );
        },
        catch: () => botError('The mission credential file cannot be written.'),
      });
      const config = (...args: ReadonlyArray<string>) =>
        runGit(path, ['config', '--worktree', ...args]);
      yield* runGit(path, ['config', 'extensions.worktreeConfig', 'true']);
      yield* config('user.name', user.login);
      yield* config('user.email', user.email);
      yield* config('commit.gpgsign', 'false');
      yield* config('remote.origin.pushurl', pushUrl);
      // The mission skill reads which forge's commands to use, since a host name may not say.
      yield* config('pocket-comms.forge', repository.host === '' ? 'gitea' : repository.forge);
      // An empty helper first drops the owner's helpers, such as the keychain, for this worktree;
      // the bot's helper answers only for the forge's server.
      yield* config('--replace-all', 'credential.helper', '');
      yield* config(
        '--replace-all',
        `credential.${server.protocol}//${server.host}.helper`,
        `!f() { test "$1" = get && cat ${shellWord(credentials)}; }; f`,
      );
    }).pipe(Effect.withSpan('MissionBot.prepareWorktree'));

  return MissionBotOutbound.of({
    get configured() {
      return anyToken();
    },
    configuredFor: (repository) => {
      const host = hostOf(repository);
      return host !== '' && Option.isSome(tokenFor(host));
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
