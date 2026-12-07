import * as Config from 'effect/Config';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * The server listens on the loopback interface only; `tailscale serve` is the one way in
 * (spec 004, requirement 19).
 */
export const HOST = '127.0.0.1';

/** An optional setting; an empty value counts as none. */
const optionalString = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map(Option.filter((value) => value.trim() !== '')),
  );

/** The server's settings, from the environment. */
export const serverConfig = Config.all({
  port: Config.Port('COMMS_PORT').pipe(Config.withDefault(4410)),
  // The Tailscale login that may use the app; required, no default (spec 044, ADR 0025).
  allowedLogin: Config.String('COMMS_ALLOWED_LOGIN'),
  // The program that runs the agents (ADR 0015, spec 033); any other value stops the start.
  multiplexer: Config.schema(Schema.Literals(['herdr', 'hc']), 'COMMS_MULTIPLEXER').pipe(
    Config.withDefault('herdr' as const),
  ),
  socketPath: Config.String('HERDR_SOCKET_PATH').pipe(
    Config.withDefault(join(homedir(), '.config', 'herdr', 'herdr.sock')),
  ),
  hcSocketPath: Config.String('HC_SOCKET').pipe(
    Config.withDefault(join(homedir(), '.local', 'state', 'herdr-core', 'default', 'default.sock')),
  ),
  webDist: Config.option(Config.String('COMMS_WEB_DIST')),
  repositoriesRoot: Config.String('COMMS_PROJECTS_ROOT').pipe(
    Config.withDefault(join(homedir(), 'Development', 'projects')),
  ),
  // Where git adds a new task's worktree, beside Herdr's own (ADR 0015).
  worktreesRoot: Config.String('COMMS_WORKTREES_DIR').pipe(
    Config.withDefault(join(homedir(), '.herdr', 'worktrees')),
  ),
  // Split on whitespace only; the arguments never pass through a shell (spec 005, requirement 12).
  agentArgs: Config.String('COMMS_AGENT_ARGS').pipe(
    Config.withDefault(''),
    Config.map((args) => args.split(/\s+/u).filter((arg) => arg !== '')),
  ),
  // The app's Gitea; none means the instance has no forge (spec 044, ADR 0025).
  giteaUrl: optionalString('COMMS_GITEA_URL'),
  // A secret: it stays redacted, and an empty value counts as none (spec 006, requirement 2).
  giteaToken: Config.option(Config.Redacted('COMMS_GITEA_TOKEN')).pipe(
    Config.map(Option.filter((token) => Redacted.value(token).trim() !== '')),
  ),
  // The mission bot's own token (spec 035, ADR 0019); none leaves missions off.
  missionToken: Config.option(Config.Redacted('COMMS_MISSION_GITEA_TOKEN')).pipe(
    Config.map(Option.filter((token) => Redacted.value(token).trim() !== '')),
  ),
  // pocket-cloud's deploy script (spec 036, ADR 0020); none leaves deploys off.
  deployScript: Config.option(Config.String('COMMS_DEPLOY_SCRIPT')).pipe(
    Config.map(Option.filter((path) => path.trim() !== '')),
  ),
  giteaHosts: Config.String('COMMS_GITEA_HOSTS').pipe(
    Config.withDefault('gitea'),
    Config.map((hosts) =>
      hosts
        .split(',')
        .map((host) => host.trim())
        .filter((host) => host !== ''),
    ),
  ),
  // The repositories the one-time seed of the planets leaves out (spec 041).
  seedExclude: Config.String('COMMS_SEED_EXCLUDE').pipe(
    Config.withDefault(''),
    Config.map((names) =>
      names
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name !== ''),
    ),
  ),
  // The logbook's PostgreSQL database (ADR 0024), a secret; none leaves the logbook not set up.
  databaseUrl: Config.option(Config.Redacted('COMMS_DATABASE_URL')).pipe(
    Config.map(Option.filter((url) => Redacted.value(url).trim() !== '')),
  ),
  // The git URL of the instance's flight archive (spec 042, ADR 0023); none makes agents ask.
  flightArchive: optionalString('COMMS_FLIGHT_ARCHIVE'),
  // The git URL of the instance's memory core on the app's Gitea (spec 051, ADR 0026); none
  // leaves the to-dos off.
  // Read only for the one-time copy into the memory core setting (spec 056).
  memoryCore: optionalString('COMMS_MEMORY_CORE'),
  // The brainstorm's state (spec 013).
  stateDir: Config.String('COMMS_STATE_DIR').pipe(
    Config.withDefault(join(homedir(), '.pocket-comms')),
  ),
  // The brainstorm's model, for the start-up log; the agent package reads the
  // `COMMS_BRAINSTORM_*` settings itself (ADR 0014).
  brainstormModel: optionalString('COMMS_BRAINSTORM_MODEL'),
  // The speech-to-text service of voice messages; `speechSettings` combines the two.
  speechUrl: optionalString('COMMS_SPEECH_URL'),
  speechModel: optionalString('COMMS_SPEECH_MODEL'),
});

/**
 * Voice messages need both speech settings and an http URL; otherwise they stay off and the log
 * says why.
 */
export type SpeechSettings =
  | { readonly _tag: 'On'; readonly url: string; readonly model: string }
  | { readonly _tag: 'Off' }
  | { readonly _tag: 'HalfSet' }
  | { readonly _tag: 'BadUrl' };

const isHttpUrl = (url: string) => {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

export const speechSettings = (
  url: Option.Option<string>,
  model: Option.Option<string>,
): SpeechSettings => {
  if (Option.isSome(url) && Option.isSome(model)) {
    if (!isHttpUrl(url.value)) return { _tag: 'BadUrl' };
    return { _tag: 'On', url: url.value, model: model.value };
  }
  return Option.isNone(url) && Option.isNone(model) ? { _tag: 'Off' } : { _tag: 'HalfSet' };
};
