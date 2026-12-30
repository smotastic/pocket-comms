import { commsServerLayer } from '@pocket-comms/comms-api';
import {
  ActivityInbound,
  AgentsInbound,
  BrainstormInbound,
  MultiplexerOutbound,
  ImagesInbound,
  IssuesInbound,
  PullRequestsInbound,
  CurrentWorkInbound,
  TaskStartsInbound,
  PushInbound,
  makePlanetRegistry,
  MissionsInbound,
  AutopilotInbound,
  PlanetsInbound,
  QuickRepliesInbound,
  ModelsInbound,
  UsageInbound,
  SpeechInbound,
  FlightArchiveInbound,
  TodosInbound,
  MemoryInbound,
  MemoryCoreSettingsInbound,
  LogbookInbound,
  TasksInbound,
  InstanceSettingsInbound,
  HomeListenerInbound,
  AccessInbound,
  AgentToolsInbound,
  logbookStoresLayer,
} from '@pocket-comms/comms-application';
import {
  Autopilot,
  UsageLimits,
  Brainstorm,
  Forge,
  Hc,
  Herdr,
  Images,
  MissionBot,
  Deploy,
  FlightArchive,
  GitHosts,
  MemoryCore,
  MemoryCoreSettings,
  Logbook,
  Missions,
  Planets,
  Repositories,
  PullRequests,
  TaskStarts,
  QuickReplies,
  ModelSettings,
  PiModels,
  Seen,
  StatusHistory,
  Conversation,
  ServerLifecycle,
  LocalAccess,
  HomeCertificate,
  DeliveredVoiceMessages,
} from '@pocket-comms/comms-infrastructure';
import { speechSettings } from './config.js';
import { LiveSettings, reloading } from './live-settings.js';
import { PgClient } from '@effect/sql-pg';
import { layerPiRuntime } from '@smotastic/pocket-agent/pi';
import * as Push from '@smotastic/pocket-push/web-push';
import { layerOpenAiTranscriber, layerTranscriberNotSetUp } from '@smotastic/pocket-agent/speech';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Stream from 'effect/Stream';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Redacted from 'effect/Redacted';
import type { InstanceSettings as Settings, TeaLogin } from '@pocket-comms/comms-domain';
import { join } from 'node:path';

// The composition root of the server: it wires the adapters. It holds no business logic.

/**
 * Who runs the server, as every push names it. Push services take only an `https:` or `mailto:`
 * address, and Apple refuses a made-up one.
 */
const PUSH_SUBJECT = 'https://github.com/smotastic/pocket-comms';

/** How requests name this app to the brainstorm's model provider. */
const ATTRIBUTION = { name: 'pocket-comms', url: 'https://github.com/smotastic/pocket-comms' };

export interface ServerOptions {
  /**
   * The settings as the server starts. The settings that need a restart (the port and the
   * database) are read from here; the others are read live from the settings folder (ADR 0028).
   */
  readonly settings: Settings;
  /** The home folder that holds the agents' session files, and the settings' defaults. */
  readonly home: string;
  /** The settings folder, where the memory core setting is kept. */
  readonly settingsDir: string;
  /** The Claude settings of a mission's agent: auto mode and the deny list (ADR 0019). */
  readonly missionSettings: string;
  /**
   * The command of the mission status line that reports Claude's usage limits into the state
   * folder's `limits` folder, which is added as its last word; none leaves it out.
   */
  readonly missionStatusLine?: ReadonlyArray<string>;
  /** pocket-cloud's deploy script; none leaves deploys off (ADR 0020). */
  readonly deployScript?: Option.Option<string>;
  /**
   * `COMMS_MEMORY_CORE`: read only to copy it once into the memory core setting when there is
   * none; the owner sets the memory core in the app.
   */
  readonly memoryCore?: Option.Option<string>;
  /**
   * The folder of the server's stored state: the brainstorm, images, push devices, quick replies,
   * planets, missions and the attached pull requests.
   */
  readonly stateDir: string;
  /** A service manager runs the server, so it can restart itself for a changed setting. */
  readonly canRestart?: boolean;
  /** `PI_CODING_AGENT_DIR`, which moves Pi's folder for the brainstorm as it does for Pi. */
  readonly piAgentDir?: string;
  readonly webDist?: string;
  /** The release's version, from its `VERSION` file; `dev` outside a release. */
  readonly version?: string;
  /** How the forge CLIs (`tea`, `gh`, `glab`), `ssh` and `tailscale` are run; tests give a fake. */
  readonly forgeRun?: Forge.CliRunner;
}

/** The name of the forge's adapter group, as `LiveSettings` announces its new builds. */
const FORGE = 'forge adapters';

/** A Gitea the mission bot works on, its host, and the bot's token there. */
interface BotTarget {
  readonly url: string;
  readonly host: string;
  readonly token: Redacted.Redacted<string>;
}

/**
 * The Gitea of the first `tea` login whose host has a mission bot token, with that token: the
 * memory core's mission bot (spec 056), and the host of missions kept before spec 067.
 */
const botTargetOf = (
  logins: ReadonlyArray<TeaLogin>,
  tokens: Readonly<Record<string, string>>,
): Option.Option<BotTarget> => {
  const login = logins.find((each) => tokens[each.host] !== undefined);
  const token = login === undefined ? undefined : tokens[login.host];
  return login === undefined || token === undefined
    ? Option.none()
    : Option.some({ url: login.url, host: login.host, token: Redacted.make(token) });
};

/** The brainstorm's settings under the names the agent package reads (ADR 0014). */
const brainstormEnvironment = (settings: Settings, piAgentDir: string | undefined) => {
  const entries: Array<[string, string | undefined]> = [
    ['COMMS_BRAINSTORM_PROVIDER', settings.brainstormProvider],
    ['COMMS_BRAINSTORM_MODEL', settings.brainstormModel],
    ['COMMS_BRAINSTORM_API_KEY', settings.brainstormApiKey],
    ['COMMS_BRAINSTORM_THINKING', settings.brainstormThinking],
    ['COMMS_BRAINSTORM_PI_AUTH_FILE', settings.piCredentialFile],
    ['PI_CODING_AGENT_DIR', piAgentDir],
  ];
  return Object.fromEntries(
    entries.filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
};

/**
 * The adapters: Herdr or hc over its socket (built again when the machine's settings change), session files below `home`, git below the projects
 * folder, each planet's forge through its CLI (spec 067), Pi in process with the brainstorm's settings (ADR 0014), the stores in
 * `stateDir`, the logbook in its database when there is one, Web Push to the devices, the speech
 * service of voice messages when set up, and memory for the rest. The forge, the flight archive,
 * the brainstorm and the speech service are built again when their settings change.
 */
export const services = ({
  settings,
  home,
  settingsDir,
  deployScript,
  memoryCore,
  missionSettings,
  missionStatusLine,
  stateDir,
  piAgentDir,
  canRestart = false,
  forgeRun,
}: Omit<ServerOptions, 'webDist' | 'version'>) => {
  // The forge CLIs' logins are read once and kept a while; a fresh preflight reads them again.
  const detection = Effect.runSync(
    Forge.makeDetection(forgeRun === undefined ? {} : { run: forgeRun }),
  );
  const forge = reloading({
    name: FORGE,
    home,
    // A changed mission bot token builds the bot again, and the memory core follows it.
    select: (current) => ({ tokens: current.missionBotTokens }),
    build: ({ tokens }) =>
      Layer.unwrap(
        Effect.map(detection.logins, () => {
          const target = () => botTargetOf(detection.current().tea.logins, tokens);
          return Layer.mergeAll(
            Forge.layer({ detection, ...(forgeRun === undefined ? {} : { run: forgeRun }) }),
            MissionBot.layer({
              tokenFor: (host) => Option.map(Option.fromNullishOr(tokens[host]), Redacted.make),
              anyToken: () => Object.keys(tokens).length > 0,
              giteaUrlFor: (host) =>
                detection.current().tea.logins.find((login) => login.host === host)?.url,
              defaultHost: () => Option.getOrUndefined(target())?.host,
              ...(forgeRun === undefined ? {} : { run: forgeRun }),
              stateDir,
              settingsPath: missionSettings,
              statusLine:
                missionStatusLine === undefined
                  ? undefined
                  : [...missionStatusLine, join(stateDir, UsageLimits.LIMITS_FOLDER)],
            }),
            // The memory core lives on the git host the owner sets in the app; the mission bot's
            // token is one choice on its Gitea. `COMMS_MEMORY_CORE` is read only for a copy.
            MemoryCoreSettings.layerFile({
              folder: settingsDir,
              oldFolder: stateDir,
              facts: {
                seedUrl: Option.getOrUndefined(memoryCore ?? Option.none()),
                get appGiteaUrl() {
                  return Option.getOrUndefined(target())?.url;
                },
                get missionBotToken() {
                  return Option.getOrUndefined(target())?.token;
                },
              },
            }),
          );
        }),
      ),
  });
  // A changed multiplexer or socket builds the multiplexer's adapter again, without a restart.
  const multiplexerLayer = reloading({
    name: 'multiplexer',
    home,
    select: (current) =>
      current.multiplexer === 'hc'
        ? { multiplexer: 'hc' as const, socket: current.hcSocket }
        : { multiplexer: 'herdr' as const, socket: current.herdrSocket },
    build: ({ multiplexer, socket }) =>
      Layer.unwrap(
        LiveSettings.use((liveSettings) => {
          const agentArgs = () => liveSettings.current().agentArguments;
          return Effect.succeed(
            multiplexer === 'hc'
              ? Hc.layerSocket({ path: socket, agentArgs })
              : Herdr.layerSocket({ path: socket, agentArgs }),
          );
        }),
      ),
  });
  const repositoriesLayer = Layer.unwrap(
    LiveSettings.use((liveSettings) =>
      Effect.succeed(
        Repositories.layerGit({
          root: () => liveSettings.current().projectsFolder,
          worktreesRoot: () => liveSettings.current().worktreesFolder,
        }),
      ),
    ),
  );
  const memoryCoreLayer = MemoryCore.layer({ stateDir }).pipe(Layer.provide(GitHosts.layer()));
  return Layer.mergeAll(
    multiplexerLayer,
    repositoriesLayer,
    forge,
    // The Claude hook (`claude-hook.ts`) keeps the waiting questions in the same state folder.
    Conversation.layerFiles({ home, questions: join(stateDir, 'questions') }),
    // Optional: without a model the server starts and the brainstorm says what is missing.
    reloading({
      name: 'brainstorm model',
      home,
      select: (current) => brainstormEnvironment(current, piAgentDir),
      build: (env) =>
        layerPiRuntime({
          prefix: 'COMMS_BRAINSTORM',
          required: false,
          attribution: ATTRIBUTION,
        }).pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))),
    }),
    Brainstorm.layerFile({ folder: stateDir }),
    // A forge without uploads links images on this server's tailnet address (spec 067).
    Layer.unwrap(
      Effect.map(
        Images.tailnetAddress(forgeRun === undefined ? {} : { run: forgeRun }),
        (address) => Images.layerFolder({ stateDir, address }),
      ),
    ),
    // Comms kept its push files in `push/` before pocket-push; the same folder keeps the keys and
    // with them every device's subscription.
    Push.layer({ folder: join(stateDir, 'push'), subject: PUSH_SUBJECT }),
    logbookLayer(Option.map(Option.fromNullishOr(settings.databaseUrl), Redacted.make)),
    QuickReplies.layerFile({ folder: stateDir }),
    ModelSettings.layerFile({ folder: stateDir }),
    PiModels.layer(),
    PullRequests.layerFile({ folder: stateDir }),
    TaskStarts.layerFile({ folder: stateDir }),
    Planets.layerFile({ folder: stateDir }),
    Missions.layerFile({ folder: stateDir }),
    memoryCoreLayer,
    GitHosts.layer(),
    UsageLimits.layer({ stateDir }),
    Autopilot.layerFile({ folder: stateDir }),
    Deploy.layer({ script: deployScript ?? Option.none(), stateDir }),
    reloading({
      name: 'flight archive',
      home,
      select: (current) => current.flightArchive,
      build: (url) => FlightArchive.layerSetting(Option.fromNullishOr(url)),
    }),
    reloading({
      name: 'speech service',
      home,
      select: (current) =>
        speechSettings(
          Option.fromNullishOr(current.speechUrl),
          Option.fromNullishOr(current.speechModel),
        ),
      build: (speech) =>
        speech._tag === 'On'
          ? layerOpenAiTranscriber({ url: speech.url, model: speech.model })
          : layerTranscriberNotSetUp,
    }),
    Seen.layerMemory,
    StatusHistory.layerMemory,
    ServerLifecycle.layer({ port: settings.port, canRestart }),
    LocalAccess.layerFile({ folder: settingsDir }),
    HomeCertificate.layerFile({ folder: settingsDir }),
    DeliveredVoiceMessages.layerFile({ folder: stateDir }),
  ).pipe(Layer.provideMerge(LiveSettings.layer(home)));
};

/** The logbook in its database, or not set up without one (ADR 0024). */
export const logbookLayer = (database: Option.Option<Redacted.Redacted<string>>) =>
  Option.match(database, {
    onNone: () => Logbook.layerNone,
    onSome: (url) => Logbook.layerPg.pipe(Layer.provide(PgClient.layer({ url }))),
  });

/** Ready while the multiplexer answers. */
export const herdrReadiness = MultiplexerOutbound.use(
  (herdrOutbound) => herdrOutbound.snapshot,
).pipe(Effect.asVoid);

/** A memory core on the mission bot takes the new token once the forge is rebuilt. */
const memoryCoreFollowsForge = Layer.effectDiscard(
  Effect.gen(function* () {
    const liveSettings = yield* LiveSettings;
    const memoryCoreSettingsInbound = yield* MemoryCoreSettingsInbound;
    yield* liveSettings.rebuilt.pipe(
      Stream.filter((name) => name === FORGE),
      Stream.runForEach(() => memoryCoreSettingsInbound.refresh),
      Effect.forkScoped,
    );
  }),
);

/** Registers the planets once, when the server starts without a registry (spec 034). */
const seedPlanetsLayer = (excluded: ReadonlyArray<string>) =>
  Layer.effectDiscard(
    makePlanetRegistry.pipe(
      Effect.flatMap((registry) => registry.seed(new Set(excluded))),
      Effect.catchTag('PlanetsStoreError', (error) =>
        Effect.logError('The planets were not seeded').pipe(
          Effect.annotateLogs({ reason: error.reason }),
        ),
      ),
    ),
  );

/** Every route of the server, with the use cases on the adapters. */
export const server = ({ webDist, version, ...adapters }: ServerOptions) =>
  commsServerLayer({
    readiness: herdrReadiness,
    ...(webDist === undefined ? {} : { webDist }),
    ...(version === undefined ? {} : { version }),
  }).pipe(
    Layer.provide([
      AgentsInbound.layer,
      TasksInbound.layer,
      IssuesInbound.layer,
      BrainstormInbound.layer,
      ImagesInbound.layer,
      PushInbound.layer,
      ActivityInbound.layer,
      QuickRepliesInbound.layer,
      SpeechInbound.layer,
      PullRequestsInbound.layer,
      CurrentWorkInbound.layer,
      TaskStartsInbound.layer,
      PlanetsInbound.layer,
      MissionsInbound.layer,
      AutopilotInbound.layer,
      seedPlanetsLayer(adapters.settings.seedExclusions),
      FlightArchiveInbound.layer,
      TodosInbound.layer,
      MemoryInbound.layer,
      memoryCoreFollowsForge.pipe(Layer.provideMerge(MemoryCoreSettingsInbound.layer)),
      LogbookInbound.layer,
      ModelsInbound.layer,
      UsageInbound.layer,
      InstanceSettingsInbound.layer,
      AccessInbound.layer,
      // The tools of the MCP server at `/mcp`, on the server's one mission loop.
      AgentToolsInbound.layer.pipe(
        Layer.provide([
          AgentsInbound.layer,
          IssuesInbound.layer,
          MissionsInbound.layer,
          PlanetsInbound.layer,
        ]),
      ),
    ]),
    // The home listener (spec 070) shares these use cases; `main.ts` serves it beside the app.
    Layer.provideMerge(HomeListenerInbound.layer),
    // The planets, missions and Autopilot stores, as every use case sees them, write the logbook.
    Layer.provideMerge(logbookStoresLayer),
    Layer.provideMerge(services(adapters)),
  );
