import { commsServerLayer } from '@pocket-comms/comms-api';
import {
  ActivityInbound,
  AgentsInbound,
  BrainstormInbound,
  MultiplexerOutbound,
  ImagesInbound,
  IssuesInbound,
  PullRequestsInbound,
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
  logbookStoresLayer,
} from '@pocket-comms/comms-application';
import {
  Autopilot,
  UsageLimits,
  Brainstorm,
  Gitea,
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
} from '@pocket-comms/comms-infrastructure';
import { PgClient } from '@effect/sql-pg';
import { layerPiRuntime } from '@smotastic/pocket-agent/pi';
import * as Push from '@smotastic/pocket-push/web-push';
import {
  layerOpenAiTranscriber,
  layerTranscriberNotSetUp,
  type OpenAiTranscriberOptions,
} from '@smotastic/pocket-agent/speech';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import type * as Redacted from 'effect/Redacted';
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
  readonly allowedLogin: string;
  /** The program that runs the agents (ADR 0015, spec 033). */
  readonly multiplexer: 'herdr' | 'hc';
  /** Herdr's socket. */
  readonly socketPath: string;
  /** hc's socket. */
  readonly hcSocketPath: string;
  /** The home folder that holds the agents' session files. */
  readonly home: string;
  /** The folder whose git repositories a task can start in (spec 005). */
  readonly repositoriesRoot: string;
  /** The folder that holds the new tasks' worktrees, one folder per planet (ADR 0015). */
  readonly worktreesRoot: string;
  /** Extra arguments for every agent the app starts. */
  readonly agentArgs: ReadonlyArray<string>;
  /** The Gitea server whose issues the app reads (spec 006). */
  /** The app's Gitea; no URL means the instance has no forge (spec 044). */
  readonly gitea: Omit<Gitea.HttpOptions, 'url'> & { readonly url: Option.Option<string> };
  /** The mission bot's token on that Gitea; none leaves missions off (spec 035). */
  readonly missionToken: Option.Option<Redacted.Redacted<string>>;
  /** The Claude settings of a mission's agent: auto mode and the deny list (ADR 0019). */
  readonly missionSettings: string;
  /**
   * The command of the mission status line that reports Claude's usage limits into the state
   * folder's `limits` folder, which is added as its last word (spec 038); none leaves it out.
   */
  readonly missionStatusLine?: ReadonlyArray<string>;
  /** pocket-cloud's deploy script; none leaves deploys off (spec 036). */
  readonly deployScript?: Option.Option<string>;
  /** The repositories the one-time seed of the planets leaves out (spec 041); none by default. */
  readonly seedExclude?: ReadonlyArray<string>;
  /** The git URL of the instance's flight archive (spec 042); none makes agents ask the owner. */
  readonly flightArchive?: Option.Option<string>;
  /**
   * `COMMS_MEMORY_CORE`: read only to copy it once into the memory core setting when there is
   * none (spec 056); the owner sets the memory core in the app.
   */
  readonly memoryCore?: Option.Option<string>;
  /** The logbook's PostgreSQL database (ADR 0024); none leaves the logbook not set up. */
  readonly database?: Option.Option<Redacted.Redacted<string>>;
  /**
   * The folder of the server's stored state: the brainstorm (spec 013), images (spec 014),
   * push devices (spec 018), quick replies (spec 025) and the attached pull requests (spec 031).
   */
  readonly stateDir: string;
  /** The speech-to-text service of voice messages; none leaves them off. */
  readonly speech?: OpenAiTranscriberOptions;
  readonly webDist?: string;
}

/**
 * The adapters: Herdr or hc over its socket, session files below `home`, git below `repositoriesRoot`,
 * Gitea over HTTP, Pi in process with the `COMMS_BRAINSTORM_*` settings (spec 013, ADR 0014), the brainstorm, the images, the
 * push devices and the quick replies in `stateDir`, the logbook in its database when there is one, Web Push to the devices, the speech service of
 * voice messages when set up, and memory for the rest.
 */
export const services = ({
  multiplexer,
  socketPath,
  hcSocketPath,
  home,
  repositoriesRoot,
  worktreesRoot,
  agentArgs,
  gitea,
  missionToken,
  deployScript,
  flightArchive,
  memoryCore,
  database,
  missionSettings,
  missionStatusLine,
  stateDir,
  speech,
}: Omit<ServerOptions, 'allowedLogin' | 'webDist'>) => {
  const missionBot = MissionBot.layer({
    // Without a forge there is no Gitea to work on, so the mission bot has no token.
    url: Option.getOrElse(gitea.url, () => ''),
    token: Option.isSome(gitea.url) ? missionToken : Option.none(),
    stateDir,
    settingsPath: missionSettings,
    statusLine:
      missionStatusLine === undefined
        ? undefined
        : [...missionStatusLine, join(stateDir, UsageLimits.LIMITS_FOLDER)],
  });
  // The memory core lives on the git host the owner sets in the app (spec 056); the mission bot's
  // token is one choice on the app's Gitea. `COMMS_MEMORY_CORE` is read only for a one-time copy.
  const missionBotToken = Option.isSome(gitea.url) ? missionToken : Option.none();
  const memoryCoreLayer = MemoryCore.layer({ stateDir }).pipe(Layer.provide(GitHosts.layer()));
  const memoryCoreSettingsLayer = MemoryCoreSettings.layerFile({
    folder: stateDir,
    facts: {
      seedUrl: Option.getOrUndefined(memoryCore ?? Option.none()),
      appGiteaUrl: Option.getOrUndefined(gitea.url),
      missionBotToken: Option.getOrUndefined(missionBotToken),
    },
  });
  return Layer.mergeAll(
    multiplexer === 'hc'
      ? Hc.layerSocket({ path: hcSocketPath, agentArgs })
      : Herdr.layerSocket({ path: socketPath, agentArgs }),
    Repositories.layerGit({ root: repositoriesRoot, worktreesRoot }),
    Option.match(gitea.url, {
      onNone: () => Gitea.layerNone,
      onSome: (url) => Gitea.layerHttp({ ...gitea, url }),
    }),
    // The Claude hook (`claude-hook.ts`) keeps the waiting questions in the same state folder.
    Conversation.layerFiles({ home, questions: join(stateDir, 'questions') }),
    // Optional: without a model the server starts and the brainstorm says what is missing.
    layerPiRuntime({ prefix: 'COMMS_BRAINSTORM', required: false, attribution: ATTRIBUTION }),
    Brainstorm.layerFile({ folder: stateDir }),
    Images.layerFolder({ stateDir }),
    // Comms kept its push files in `push/` before pocket-push; the same folder keeps the keys and
    // with them every device's subscription.
    Push.layer({ folder: join(stateDir, 'push'), subject: PUSH_SUBJECT }),
    logbookLayer(database ?? Option.none()),
    QuickReplies.layerFile({ folder: stateDir }),
    ModelSettings.layerFile({ folder: stateDir }),
    PiModels.layer(),
    PullRequests.layerFile({ folder: stateDir }),
    TaskStarts.layerFile({ folder: stateDir }),
    Planets.layerFile({ folder: stateDir }),
    Missions.layerFile({ folder: stateDir }),
    missionBot,
    memoryCoreLayer,
    memoryCoreSettingsLayer,
    GitHosts.layer(),
    UsageLimits.layer({ stateDir }),
    Autopilot.layerFile({ folder: stateDir }),
    Deploy.layer({ script: deployScript ?? Option.none(), stateDir }),
    FlightArchive.layerSetting(flightArchive ?? Option.none()),
    speech === undefined ? layerTranscriberNotSetUp : layerOpenAiTranscriber(speech),
    Seen.layerMemory,
    StatusHistory.layerMemory,
  );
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
export const server = ({ allowedLogin, webDist, seedExclude, ...adapters }: ServerOptions) =>
  commsServerLayer({
    allowedLogin,
    readiness: herdrReadiness,
    ...(webDist === undefined ? {} : { webDist }),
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
      TaskStartsInbound.layer,
      PlanetsInbound.layer,
      MissionsInbound.layer,
      AutopilotInbound.layer,
      seedPlanetsLayer(seedExclude ?? []),
      FlightArchiveInbound.layer,
      TodosInbound.layer,
      MemoryInbound.layer,
      MemoryCoreSettingsInbound.layer,
      LogbookInbound.layer,
      ModelsInbound.layer,
      UsageInbound.layer,
    ]),
    // The planets, missions and Autopilot stores, as every use case sees them, write the logbook.
    Layer.provideMerge(logbookStoresLayer),
    Layer.provideMerge(services(adapters)),
  );
