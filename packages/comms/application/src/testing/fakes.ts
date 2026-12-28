import {
  PushKeys,
  PushSender,
  PushStoreError,
  PushSubscriptions,
  type PushSubscription,
} from '@smotastic/pocket-push';
import {
  activityOfEntry,
  type ActivityEvent,
  type LogbookEntry,
  IN_PROGRESS_LABEL,
  OTHER_GROUP,
  parsePullRequestPath,
  parseRemote,
  type Agent,
  type Entry,
  type ChangedFile,
  type TaskStart,
  type PullRequestRef,
  type BackgroundItem,
  type Issue,
  type Notification,
  type Repository,
  type ConversationEntry,
  type Workspace,
  type Multiplexer,
  type Worktree,
  type PlanetRegistry,
  type CiRun,
  type ForgeRelease,
  type ReleaseCommit,
  EMPTY_AUTOPILOT,
  EMPTY_MISSIONS,
  type AutopilotFile,
  type RepositoryName,
  type MissionsFile,
  type UsageRecord,
  type LimitReport,
  type ModelDefaults,
  type ModelOption,
  commitAuthor,
  gitHostName,
  isSameRepository,
  LOCAL_AUTHOR,
  type CommitAuthor,
  type GitHost,
  type GitHostUser,
  type MemoryCoreStatus,
  type RepositoryAddress,
  type CodeFileRead,
  type CodeMatch,
  type CodeRevision,
  MAX_RAW_MATCHES,
} from '@pocket-comms/comms-domain';
import { AgentRuntime, type Clip, type ModelChoice, type TurnInput } from '@smotastic/pocket-agent';
import {
  layerFakeTranscriber,
  scriptedTurn,
  type ScriptStep,
} from '@smotastic/pocket-agent/testing';
import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as PubSub from 'effect/PubSub';
import * as Redacted from 'effect/Redacted';
import * as Stream from 'effect/Stream';
import {
  ForgeNotReachableError,
  ForgeUnavailableError,
  MultiplexerRejectedError,
  IssueNotFoundError,
  PullRequestNotFoundError,
  MultiplexerUnavailableError,
  RepositoryGitError,
  QuickRepliesStoreError,
  ModelSettingsStoreError,
  PullRequestsStoreError,
  TaskStartsStoreError,
  ConversationUnavailableError,
  PlanetsStoreError,
  MissionBotError,
  DeployError,
  MissionsStoreError,
  LogbookStoreError,
  GitHostRefusedError,
  MemoryCoreError,
  MemoryCoreMoveRefusedError,
  MemoryCoreSettingsStoreError,
  MemoryCoreNotConfiguredError,
  MemoryCorePushError,
} from '../errors.js';
import {
  MemoryCoreOutbound,
  type MemoryCoreCommit,
  type MemoryCoreRemote,
} from '../ports/memory-core.outbound.port.js';
import { GitHostOutbound } from '../ports/git-host.outbound.port.js';
import {
  MemoryCoreSettingsOutbound,
  type MemoryCoreInstanceFacts,
  type StoredMemoryCoreSetting,
} from '../ports/memory-core-settings.outbound.port.js';
import { MissionBotOutbound } from '../ports/mission-bot.outbound.port.js';
import {
  DeployOutbound,
  type DeployJob,
  type DeployResult,
} from '../ports/deploy.outbound.port.js';
import { MissionsOutbound } from '../ports/missions.outbound.port.js';
import { AutopilotOutbound } from '../ports/autopilot.outbound.port.js';
import { UsageLimitsOutbound } from '../ports/usage-limits.outbound.port.js';
import { ModelSettingsOutbound } from '../ports/model-settings.outbound.port.js';
import { PiModelsOutbound } from '../ports/pi-models.outbound.port.js';
import { LogbookOutbound, type StampedLogbookEntry } from '../ports/logbook.outbound.port.js';
import {
  BrainstormStoreOutbound,
  type StoredBrainstorm,
} from '../ports/brainstorm-store.outbound.port.js';
import {
  ForgeOutbound,
  type PullRequestAddress,
  type PullRequestInfo,
  type RepositoryFinding,
} from '../ports/forge.outbound.port.js';
import { MultiplexerOutbound, type StartedAgent } from '../ports/multiplexer.outbound.port.js';
import { ImagesOutbound, type StoredImage } from '../ports/images.outbound.port.js';
import {
  SeenOutbound,
  StatusHistoryOutbound,
  type StatusMark,
} from '../ports/memory.outbound.port.js';
import { PlanetsOutbound } from '../ports/planets.outbound.port.js';
import { RepositoriesOutbound } from '../ports/repositories.outbound.port.js';
import { QuickRepliesOutbound } from '../ports/quick-replies.outbound.port.js';
import { PullRequestsOutbound, type AttachedLists } from '../ports/pull-requests.outbound.port.js';
import { TaskStartsOutbound } from '../ports/task-starts.outbound.port.js';
import {
  ConversationOutbound,
  type SubagentMeta,
  type ConversationSource,
} from '../ports/conversation.outbound.port.js';

/** One request the fake Herdr received, so a test can prove what was sent, and what was not. */
/** A committed file of a fake planet (spec 054): its text or bytes, or a symlink. */
export type FakeCodeFile = string | Uint8Array | { readonly symlink: string };

/** The committed code of a fake planet: the revision it reads, or none to fail, and its files. */
export interface FakeCode {
  readonly revision: CodeRevision | undefined;
  readonly files: ReadonlyMap<string, FakeCodeFile>;
}

const isSymlink = (file: FakeCodeFile): file is { readonly symlink: string } =>
  typeof file === 'object' && 'symlink' in file;

const below = (path: string, folder: string) =>
  folder === '' || path === folder || path.startsWith(`${folder}/`);

export interface MultiplexerCall {
  readonly method:
    | 'snapshot'
    | 'readScreen'
    | 'readAgent'
    | 'prompt'
    | 'typeText'
    | 'sendKeys'
    | 'openWorktree'
    | 'openShell'
    | 'closeWorkspace'
    | 'startAgent';
  readonly target?: string;
  readonly params?: unknown;
}

/**
 * The state behind the fakes of the outbound ports. A test changes it directly and publishes on
 * `herdrChanges` or `conversationAppends` to drive the streams.
 */
export class FakeState extends Context.Service<
  FakeState,
  {
    agents: Array<Agent>;
    workspaces: Array<Workspace>;
    readonly screens: Map<string, string>;
    /** Panes whose screen shows no input: typed text and keys leave it as it is. */
    readonly frozenScreens: Set<string>;
    /** Whether reading a screen fails once a pane took typed text or keys. */
    screenReadsFailAfterInput: boolean;
    /** Session id to conversation. */
    readonly conversations: Map<
      string,
      {
        entries: Array<ConversationEntry>;
        modifiedAt: number;
        background?: ReadonlyArray<BackgroundItem>;
        usage?: ReadonlyArray<UsageRecord>;
      }
    >;
    /** What a subagent's meta file says, by `subagentKey`. */
    readonly subagentMetas: Map<string, SubagentMeta>;
    /** Pane id to the Herdr error code that a command for it fails with. */
    readonly rejects: Map<string, string>;
    available: boolean;
    /** Which multiplexer the fake reports itself as. */
    multiplexer: Multiplexer;
    readonly calls: Array<MultiplexerCall>;
    readonly herdrChanges: PubSub.PubSub<void>;
    readonly conversationAppends: PubSub.PubSub<{
      /** The session, or a subagent's conversation by `subagentKey`. */
      readonly session: string;
      readonly entries: ReadonlyArray<ConversationEntry>;
    }>;
    readonly seen: Set<string>;
    readonly seenChanges: PubSub.PubSub<void>;
    readonly history: Map<string, StatusMark>;
    planets: Array<Repository>;
    /** How often every repository below the root was read (`list`). */
    rootReads: number;
    /**
     * The planets registry: `'none'` before the seed, or the registered planets; while unset,
     * every repository of `planets` is registered at manual.
     */
    registry: PlanetRegistry | 'none' | undefined;
    readonly registryChanges: PubSub.PubSub<void>;
    /** Makes saving the registry fail with this reason. */
    registryFailure: string | undefined;
    /** Every git question the fake planets port was asked, as `<method> <planet> [<branch>]`. */
    readonly gitCalls: Array<string>;
    /** The default branch of every planet; a planet without one fails `defaultBase`. */
    readonly bases: Map<string, string>;
    /** Branches that exist, as `<planet>:<branch>`. */
    readonly branches: Set<string>;
    /** Branch names git refuses. */
    readonly badBranchNames: Set<string>;
    /** What the next `startAgent` reports; without a pane, the agent stays in the given one. */
    started: StartedAgent & { readonly paneId?: string };
    /** The panes whose prompt Herdr takes without answering, as a timeout. */
    readonly unanswered: Set<string>;
    /** What else closing a workspace does, such as ending the request of an agent in it. */
    onCloseWorkspace: Effect.Effect<void>;
    /** The panes whose agent Herdr does not yet report ready for input. */
    readonly unready: Set<string>;
    /** The `origin` URL of every planet that has one. */
    readonly origins: Map<string, string>;
    /** This machine's tailnet address for image links; none when Tailscale gives none. */
    tailnetAddress: string | undefined;
    /** The images an issue links to, which the cleanup keeps. */
    readonly linkedImages: Set<string>;
    /** The worktrees of every planet. */
    readonly worktrees: Map<string, Array<Worktree>>;
    /** The worktree folders with uncommitted or untracked changes. */
    readonly changed: Set<string>;
    /** The worktree folders git refuses to remove. */
    readonly refusedRemovals: Set<string>;
    /** The issues and pull requests of every Gitea repository, by `<owner>/<name>`. */
    readonly issues: Map<string, Array<Issue>>;
    /** The releases of every Gitea repository, by `<owner>/<name>` (spec 071). */
    readonly releases: Map<string, Array<ForgeRelease>>;
    /** The bytes of the release assets, by `<owner>/<name>@<tag>/<asset>` (spec 071). */
    readonly releaseAssets: Map<string, Uint8Array>;
    /** The fake Gitea has a token. */
    giteaConfigured: boolean;
    /** How often the forge's logins were read again (spec 067). */
    forgeRefreshes: number;
    /** Why the fake Gitea fails, when it does. */
    giteaFailure: string | undefined;
    /**
     * What Gitea holds of each repository for preflight, by `<owner>/<name>`: its default branch,
     * its files on that branch by path, and its push runs (none: Gitea does not list them).
     */
    readonly giteaRepositories: Map<
      string,
      {
        readonly defaultBranch: string;
        readonly files: ReadonlyMap<string, string>;
        readonly runs: ReadonlyArray<CiRun> | undefined;
      }
    >;
    /** Why only marking an issue in progress fails, when it does. */
    giteaMarkFailure: string | undefined;
    /** Why only changing an issue's text fails, when it does. */
    giteaUpdateFailure: string | undefined;
    /** The names of the images the fake Gitea refuses to attach. */
    readonly giteaRefusedImages: Set<string>;
    /** The repository descriptions on every forge, by `<owner>/<name>` (spec 073). */
    readonly descriptions: Map<string, string>;
    /** Every Gitea request, as `<method> <owner>/<name> [<number>]`. */
    /**
     * The pull requests of every Gitea repository, by `<owner>/<name>#<number>`, with their diff;
     * a diff of `undefined` is one over the limit.
     */
    readonly pullRequests: Map<
      string,
      PullRequestInfo & {
        readonly diff: string | undefined;
        readonly files: ReadonlyArray<ChangedFile>;
      }
    >;
    /** The saved attached pull requests, by session id. */
    attachedLists: AttachedLists;
    /** The kept task starts, by worktree folder. */
    readonly taskStarts: Map<string, TaskStart>;
    /** When set, the task starts file fails with this reason. */
    taskStartsFailure: string | undefined;
    /** When set, the attached pull requests file fails with this reason. */
    attachedListsFailure: string | undefined;
    /** When set, only reading the attached pull requests file fails, until the next save. */
    attachedListsLoadFailure: string | undefined;
    readonly giteaCalls: Array<string>;
    /** The committed code of every planet, by planet name (spec 054). */
    readonly code: Map<string, FakeCode>;
    /** The code calls, such as `codeRevision app fetch=true`. */
    readonly codeCalls: Array<string>;
    /** Runs before a revision is answered, so a test can hold Pi's tool open. */
    codeWait: Effect.Effect<void> | undefined;
    /** When set, every code call but `codeRevision` fails with this reason. */
    codeFailure: string | undefined;
    /** Why the runtime is not set up, when it is not. */
    notSetUp: string | undefined;
    /** The runtime's model takes images. */
    seesImages: boolean;
    /** The runtime's model choice (spec 048); none for a runtime without one. */
    brainstormModels: ModelChoice | undefined;
    /** The turns the scripted runtime plays, in order, and what it was given. */
    readonly script: Array<ReadonlyArray<ScriptStep>>;
    readonly turns: Array<TurnInput>;
    /** The stored brainstorm, and how often it was saved. */
    storedBrainstorm: StoredBrainstorm | undefined;
    saves: number;
    /** Which saves of the brainstorm die, as a broken disk would make them. */
    saveDies: ((brainstorm: StoredBrainstorm) => boolean) | undefined;
    /** The kept images by id, with when each was saved in epoch milliseconds. */
    readonly images: Map<string, StoredImage & { readonly savedAt: number }>;
    /** The logbook's entries, oldest first; whether it is set up, and why it fails, when it does. */
    logbook: Array<LogbookEntry>;
    logbookSetUp: boolean;
    logbookFailure: string | undefined;
    readonly logbookAppended: PubSub.PubSub<ReadonlyArray<StampedLogbookEntry>>;
    /** The subscribed devices, in the order they subscribed. */
    pushSubscriptions: Array<PushSubscription>;
    readonly pushPublicKey: string;
    /** Why the push store fails, when it does. */
    pushStoreFailure: string | undefined;
    /** Why only removing a device fails, when it does. */
    pushRemoveFailure: string | undefined;
    /** Every push sent, with when it was sent in epoch milliseconds. */
    readonly pushes: Array<{
      readonly endpoint: string;
      readonly notification: Notification;
      readonly at: number;
    }>;
    /** The endpoints whose push service answers that the subscription is gone. */
    readonly goneEndpoints: Set<string>;
    /**
     * The memory core (spec 051): whether the instance has one, its entries by id, every commit
     * with the ids it wrote, and why a write fails (`failure`, nothing kept) or is not pushed
     * (`pushFailure`, kept).
     */
    readonly memoryCore: {
      configured: boolean;
      readonly entries: Map<string, Entry>;
      /** Ids of files in the memory core that cannot be read. */
      readonly unreadable: Set<string>;
      readonly commits: Array<{ readonly message: string; readonly ids: ReadonlyArray<string> }>;
      /** The history a test sets (spec 052), newest first. */
      history: ReadonlyArray<MemoryCoreCommit>;
      failure: string | undefined;
      pushFailure: string | undefined;
      /** The repository the memory core uses (spec 056), set by `use` and `connect`. */
      remote: MemoryCoreRemote | undefined;
      /** Whether the memory core is the local one (spec 066), set by `use` and `connectLocal`. */
      local: boolean;
      status: MemoryCoreStatus;
      author: CommitAuthor | undefined;
      /** Why git cannot reach a repository a connect tries, when it cannot. */
      unreachable: string | undefined;
      /** Why a move to another repository is refused (unpushed commits), when it is. */
      moveRefused: string | undefined;
    };
    /** The memory core's saved setting (spec 056) and why its store fails, when it does. */
    memoryCoreSetting: StoredMemoryCoreSetting | undefined;
    memoryCoreSettingFailure: string | undefined;
    /** Why only the save of the memory core setting fails, when it does. */
    memoryCoreSettingSaveFailure: string | undefined;
    /** What the instance offers the memory core's setting. */
    memoryCoreFacts: MemoryCoreInstanceFacts;
    /** The git hosts' users by token value (spec 056); any other token is refused. */
    readonly gitHostUsers: Map<string, GitHostUser>;
    /** The owner's saved quick replies, none until saved. */
    quickReplies: ReadonlyArray<string> | undefined;
    /** Why the quick replies store fails, when it does. */
    quickRepliesFailure: string | undefined;
    /** The Autopilot file (spec 038). */
    autopilot: AutopilotFile;
    /** The reached usage limits by Claude session, their reset in epoch ms (spec 038). */
    readonly usageLimits: Map<string, number>;
    /** The status-line reports of spec 048. */
    limitReports: Array<LimitReport>;
    /** The owner's model defaults; `modelSettingsFail` fails their load and save. */
    modelDefaults: ModelDefaults;
    modelSettingsFail: boolean;
    /** What `pi --list-models` lists. */
    piModels: Array<ModelOption>;
    /** The missions file. */
    missions: MissionsFile;
    /** When set, saving the missions file fails with this reason. */
    missionsFailure: string | undefined;
    /** The mission bot: whether it has a token, the repositories it may not push to, why it fails, and every call as `<method> <owner>/<name> [<detail>]`. */
    readonly bot: {
      configured: boolean;
      /** Forge hosts with no bot token, though the bot has one for another host (spec 067). */
      readonly noTokenHosts: Set<string>;
      readonly noPush: Set<string>;
      /** Repositories whose issues the bot's token may not write (no `write:issue`). */
      readonly noIssueWrite: Set<string>;
      failure: string | undefined;
      /** Tags whose push Gitea refuses, for a partial tag push (issue 143). */
      readonly refusedTags: Set<string>;
      readonly calls: Array<string>;
      /** Every issue it opened, with its words (issue 144). */
      readonly openedIssues: Array<{ readonly title: string; readonly body: string }>;
    };
    /**
     * pocket-cloud's deploy script (spec 036): whether it is set up, what `check` says of each app
     * (an app missing is ready), every started run, the results by run id, and why starting fails.
     */
    readonly deploy: {
      configured: boolean;
      readonly checks: Map<string, { readonly ready: boolean; readonly reason: string }>;
      readonly started: Array<DeployJob>;
      readonly results: Map<string, DeployResult>;
      startFailure: string | undefined;
      /** The process ids of started deploys that ended; any other started one still runs. */
      readonly ended: Set<number>;
    };
    /** The combined CI state of commits, by `<owner>/<name> <sha>`; a missing one succeeded. */
    readonly commitStatuses: Map<string, 'pending' | 'success' | 'failure'>;
    /** The failed run Gitea links on a commit's status, by `<owner>/<name> <sha>` (spec 040). */
    readonly failedRuns: Map<string, string>;
    /**
     * The git facts of each planet's checkout for releases (spec 036), by planet name: its tags,
     * the commit of each ref, and its commits, oldest first, each with its sha.
     */
    readonly releaseGit: Map<
      string,
      {
        tags: Array<string>;
        readonly refs: Map<string, string>;
        commits: Array<ReleaseCommit & { readonly sha: string }>;
      }
    >;
    /** The runs of release workflows, by `<owner>/<name> <workflow> <tag>`. */
    readonly tagRuns: Map<string, CiRun>;
    /** Why reading a release run fails, when it does. */
    tagRunFailure: string | undefined;
    /** The speech service: whether it is set up, what it hears, why it fails and the voice messages it got (`clips`, as the agent package names them). */
    readonly speech: {
      available: boolean;
      text: string;
      failure: string | undefined;
      readonly clips: Array<Clip>;
    };
  }
>()('comms/application/testing/FakeState') {}

export const fakeWorkspaces: ReadonlyArray<Workspace> = [
  {
    id: 'w1',
    label: 'app',
    group: { key: '/work/app/.git', name: 'app' },
    root: '/work/app',
    planet: 'app',
    checkout: '/work/app',
  },
  {
    id: 'w2',
    label: 'feature',
    group: { key: '/work/app/.git', name: 'app' },
    root: '/work/app',
    planet: 'app',
    worktree: 'feature',
    checkout: '/worktrees/feature',
  },
  { id: 'w3', label: 'notes', group: OTHER_GROUP },
];

/** An agent with plain defaults: an idle, named Claude agent in workspace `w1`. */
export const fakeAgent = (overrides: Partial<Agent> & Pick<Agent, 'paneId'>): Agent => ({
  name: undefined,
  kind: 'claude',
  status: 'idle',
  title: 'A task',
  workspaceId: 'w1',
  cwd: '/work/app',
  session: undefined,
  completion: undefined,
  ...overrides,
});

const herdr = (state: FakeState['Service']) => {
  const command = <A>(
    call: MultiplexerCall,
    result: () => A,
  ): Effect.Effect<A, MultiplexerUnavailableError | MultiplexerRejectedError> =>
    Effect.gen(function* () {
      state.calls.push(call);
      if (!state.available) {
        return yield* new MultiplexerUnavailableError({ reason: 'connect ENOENT herdr.sock' });
      }
      const code = call.target === undefined ? undefined : state.rejects.get(call.target);
      if (code !== undefined && call.target !== undefined) {
        return yield* new MultiplexerRejectedError({
          ref: call.target,
          code,
          message: `Herdr said ${code}.`,
        });
      }
      return result();
    });
  // A program draws what it takes, so input changes the screen unless the pane's screen is frozen.
  const show = (paneId: string, input: string) => {
    if (state.frozenScreens.has(paneId)) return;
    state.screens.set(paneId, `${state.screens.get(paneId) ?? ''}\n${input}`);
  };
  return MultiplexerOutbound.of({
    get multiplexer() {
      return state.multiplexer;
    },
    // A snapshot names no agent, so Herdr never refuses it.
    snapshot: command({ method: 'snapshot' }, () => ({
      agents: [...state.agents],
      workspaces: [...state.workspaces],
    })).pipe(Effect.catchTag('MultiplexerRejectedError', Effect.die)),
    readScreen: (target) =>
      state.screenReadsFailAfterInput &&
      state.calls.some((call) => call.method === 'sendKeys' || call.method === 'typeText')
        ? Effect.fail(new MultiplexerUnavailableError({ reason: 'Herdr did not answer in time.' }))
        : command({ method: 'readScreen', target }, () => state.screens.get(target) ?? ''),
    // An agent of `agents`, by pane id or name; none answers as Herdr does.
    readAgent: (target) =>
      command({ method: 'readAgent', target }, () =>
        state.agents.find((agent) => agent.paneId === target || agent.name === target),
      ).pipe(
        Effect.flatMap((agent) =>
          agent === undefined
            ? Effect.fail(
                new MultiplexerRejectedError({
                  ref: target,
                  code: 'agent_not_found',
                  message: `agent ${target} not found`,
                }),
              )
            : Effect.succeed({
                status: agent.status,
                ready: !state.unready.has(agent.paneId),
              }),
        ),
      ),
    prompt: (target, text) =>
      command({ method: 'prompt', target, params: text }, () => undefined).pipe(
        Effect.andThen(
          state.unanswered.has(target)
            ? Effect.fail(
                new MultiplexerUnavailableError({ reason: 'Herdr did not answer in time.' }),
              )
            : Effect.void,
        ),
      ),
    typeText: (paneId, text) =>
      command({ method: 'typeText', target: paneId, params: text }, () => show(paneId, text)),
    sendKeys: (target, keys) =>
      command({ method: 'sendKeys', target, params: keys }, () => show(target, keys.join(' '))),
    // A worktree opens as the workspace that already has its checkout, else as `w-<folder>`.
    openWorktree: (opening) =>
      command({ method: 'openWorktree', target: opening.path, params: opening }, () => {
        const open = state.workspaces.find((workspace) => workspace.checkout === opening.path);
        const workspaceId = open?.id ?? `w-${opening.path}`;
        return { workspaceId, paneId: `${workspaceId}:p1`, alreadyOpen: open !== undefined };
      }),
    // Every new shell is the workspace's pane `p9`.
    openShell: (workspaceId) =>
      command({ method: 'openShell', target: workspaceId }, () => ({
        workspaceId,
        paneId: `${workspaceId}:p9`,
      })),
    closeWorkspace: (workspaceId) =>
      command({ method: 'closeWorkspace', target: workspaceId }, () => undefined).pipe(
        Effect.andThen(state.onCloseWorkspace),
      ),
    startAgent: (start) =>
      command({ method: 'startAgent', target: start.paneId, params: start }, () => ({
        ...state.started,
        paneId: state.started.paneId ?? start.paneId,
      })),
    changes: Stream.fromPubSub(state.herdrChanges),
  });
};

/** The key of a subagent's conversation in the fake's conversations and its meta files. */
export const subagentKey = (session: string, subagent: string) =>
  `${session}/subagents/${subagent}`;

const keyOf = (source: ConversationSource) =>
  source.subagent === undefined ? source.session : subagentKey(source.session, source.subagent);

const conversations = (state: FakeState['Service']) => {
  const find = (source: ConversationSource) =>
    Option.fromNullishOr(state.conversations.get(keyOf(source)));
  return ConversationOutbound.of({
    read: (source) =>
      Effect.suspend(() =>
        Option.match(find(source), {
          onNone: () =>
            Effect.fail(
              new ConversationUnavailableError({ ref: source.ref, reason: 'No session file.' }),
            ),
          onSome: (conversation) =>
            Effect.succeed({
              entries: [...conversation.entries],
              modifiedAt: conversation.modifiedAt,
            }),
        }),
      ),
    follow: (source) =>
      Stream.concat(
        Stream.sync(() => state.conversations.get(keyOf(source))?.entries ?? []),
        Stream.fromPubSub(state.conversationAppends).pipe(
          Stream.filter((append) => append.session === keyOf(source)),
          Stream.map((append) => append.entries),
        ),
      ),
    modifiedAt: (source) =>
      Effect.sync(() => Option.map(find(source), (conversation) => conversation.modifiedAt)),
    background: (source) =>
      Effect.suspend(() =>
        Option.match(find(source), {
          onNone: () =>
            Effect.fail(
              new ConversationUnavailableError({ ref: source.ref, reason: 'No session file.' }),
            ),
          onSome: (conversation) => Effect.succeed(conversation.background ?? []),
        }),
      ),
    subagentMeta: (source) =>
      Effect.sync(() => Option.fromNullishOr(state.subagentMetas.get(keyOf(source)))),
    usage: (source) =>
      Effect.suspend(() =>
        Option.match(find(source), {
          onNone: () =>
            Effect.fail(
              new ConversationUnavailableError({ ref: source.ref, reason: 'No session file.' }),
            ),
          onSome: (conversation) => Effect.succeed(conversation.usage ?? []),
        }),
      ),
  });
};

const planets = (state: FakeState['Service']) => {
  const ask = (call: string) => Effect.sync(() => void state.gitCalls.push(call));
  return RepositoriesOutbound.of({
    list: Effect.sync(() => {
      state.rootReads += 1;
      return [...state.planets];
    }),
    named: (names) =>
      Effect.sync(() =>
        state.planets
          .filter((repository) => names.includes(repository.name))
          .sort((a, b) => a.name.localeCompare(b.name)),
      ),
    isValidBranchName: (planet, branch) =>
      Effect.as(
        ask(`isValidBranchName ${planet.name} ${branch}`),
        !state.badBranchNames.has(branch),
      ),
    defaultBase: (planet) =>
      Effect.flatMap(ask(`defaultBase ${planet.name}`), () => {
        const base = state.bases.get(planet.name);
        return base === undefined
          ? Effect.fail(new RepositoryGitError({ planet: planet.name, reason: 'fetch failed' }))
          : Effect.succeed(base);
      }),
    originUrl: (planet) =>
      Effect.as(
        ask(`originUrl ${planet.name}`),
        Option.fromNullishOr(state.origins.get(planet.name)),
      ),
    worktrees: (planet) =>
      Effect.as(ask(`worktrees ${planet.name}`), [...(state.worktrees.get(planet.name) ?? [])]),
    fetchTags: (planet) => ask(`fetchTags ${planet.name}`),
    tags: (planet) =>
      Effect.as(ask(`tags ${planet.name}`), [...(state.releaseGit.get(planet.name)?.tags ?? [])]),
    // A tag contains a commit when the ref of its name is that commit or a later one.
    tagsContaining: (planet, commit) =>
      Effect.flatMap(ask(`tagsContaining ${planet.name} ${commit}`), () => {
        const git = state.releaseGit.get(planet.name);
        const at = git?.commits.findIndex((each) => each.sha === commit) ?? -1;
        if (git === undefined || at === -1) {
          return Effect.fail(
            new RepositoryGitError({ planet: planet.name, reason: `no ${commit}` }),
          );
        }
        return Effect.succeed(
          git.tags.filter((tag) => {
            const sha = git.refs.get(tag);
            return sha !== undefined && git.commits.findIndex((each) => each.sha === sha) >= at;
          }),
        );
      }),
    commitOf: (planet, ref) =>
      Effect.flatMap(ask(`commitOf ${planet.name} ${ref}`), () => {
        const sha = state.releaseGit.get(planet.name)?.refs.get(ref);
        return sha === undefined
          ? Effect.fail(new RepositoryGitError({ planet: planet.name, reason: `no ${ref}` }))
          : Effect.succeed(sha);
      }),
    commits: (planet, from, to) =>
      Effect.map(ask(`commits ${planet.name} ${from ?? '-'} ${to}`), () => {
        const git = state.releaseGit.get(planet.name);
        if (git === undefined) return [];
        const resolve = (ref: string) => git.refs.get(ref) ?? ref;
        const end = git.commits.findIndex((commit) => commit.sha === resolve(to));
        const start =
          from === undefined
            ? 0
            : git.commits.findIndex((commit) => commit.sha === resolve(from)) + 1;
        return git.commits
          .slice(start, end + 1)
          .map(({ subject, body, files }) => ({ subject, body, files }));
      }),
    codeRevision: (planet, fetch) =>
      Effect.suspend(() => {
        if (state.codeWait !== undefined) return Effect.andThen(state.codeWait, Effect.never);
        state.codeCalls.push(`codeRevision ${planet.name} fetch=${fetch}`);
        const revision = state.code.get(planet.name)?.revision;
        return revision === undefined
          ? Effect.fail(
              new RepositoryGitError({ planet: planet.name, reason: 'HEAD names no commit.' }),
            )
          : Effect.succeed(revision);
      }),
    listCodeFiles: (planet, commit, folder) =>
      Effect.suspend(() => {
        state.codeCalls.push(`listCodeFiles ${planet.name} ${commit} ${folder}`);
        if (state.codeFailure !== undefined) {
          return Effect.fail(
            new RepositoryGitError({ planet: planet.name, reason: state.codeFailure }),
          );
        }
        const files = [...(state.code.get(planet.name)?.files ?? new Map<string, FakeCodeFile>())];
        return Effect.succeed(
          files
            .filter(([path, file]) => !isSymlink(file) && below(path, folder))
            .map(([path]) => ({ path }))
            .sort((a, b) => (a.path < b.path ? -1 : 1)),
        );
      }),
    searchCode: (planet, commit, { pattern, folder, ignoreCase }) =>
      Effect.suspend(() => {
        state.codeCalls.push(`searchCode ${planet.name} ${commit} ${folder} ${pattern}`);
        if (state.codeFailure !== undefined) {
          return Effect.fail(
            new RepositoryGitError({ planet: planet.name, reason: state.codeFailure }),
          );
        }
        let expression: RegExp;
        try {
          expression = new RegExp(pattern, ignoreCase ? 'i' : '');
        } catch {
          return Effect.fail(
            new RepositoryGitError({
              planet: planet.name,
              reason: 'git grep failed: invalid pattern',
            }),
          );
        }
        const matches: Array<CodeMatch> = [];
        for (const [path, file] of [...(state.code.get(planet.name)?.files ?? [])].sort()) {
          if (typeof file !== 'string' || !below(path, folder)) continue;
          file.split('\n').forEach((text, index) => {
            if (expression.test(text)) matches.push({ path, line: index + 1, text });
          });
        }
        return Effect.succeed({
          matches: matches.slice(0, MAX_RAW_MATCHES),
          cut: matches.length > MAX_RAW_MATCHES,
        });
      }),
    readCodeFile: (planet, commit, path, maxBytes) =>
      Effect.suspend((): Effect.Effect<CodeFileRead, RepositoryGitError> => {
        state.codeCalls.push(`readCodeFile ${planet.name} ${commit} ${path}`);
        if (state.codeFailure !== undefined) {
          return Effect.fail(
            new RepositoryGitError({ planet: planet.name, reason: state.codeFailure }),
          );
        }
        const file = state.code.get(planet.name)?.files.get(path);
        if (file === undefined) return Effect.succeed({ _tag: 'missing' } as const);
        if (isSymlink(file)) return Effect.succeed({ _tag: 'symlink' } as const);
        const bytes = typeof file === 'string' ? new TextEncoder().encode(file) : file;
        return Effect.succeed(
          bytes.length > maxBytes
            ? ({ _tag: 'tooLarge', size: bytes.length } as const)
            : ({ _tag: 'content', bytes } as const),
        );
      }),
    hasChanges: (planet, path) =>
      Effect.as(ask(`hasChanges ${planet.name} ${path}`), state.changed.has(path)),
    // A new worktree is `/worktrees/<branch with - for />`, listed after the others.
    addWorktree: (planet, { branch, base }) =>
      Effect.map(ask(`addWorktree ${planet.name} ${branch} ${base}`), () => {
        const path = `/worktrees/${branch.replaceAll('/', '-')}`;
        state.worktrees.set(planet.name, [
          ...(state.worktrees.get(planet.name) ?? []),
          { path, branch },
        ]);
        return { path, branch };
      }),
    removeWorktree: (planet, path, force) =>
      Effect.flatMap(ask(`removeWorktree ${planet.name} ${path} force=${force}`), () => {
        if (state.refusedRemovals.has(path)) {
          return Effect.fail(new RepositoryGitError({ planet: planet.name, reason: 'refused' }));
        }
        state.worktrees.set(
          planet.name,
          (state.worktrees.get(planet.name) ?? []).filter((worktree) => worktree.path !== path),
        );
        return Effect.void;
      }),
    branchExists: (planet, branch) =>
      Effect.as(
        ask(`branchExists ${planet.name} ${branch}`),
        state.branches.has(`${planet.name}:${branch}`),
      ),
  });
};

// The fake Gitea is the host `gitea`, at `http://gitea.test`.
/** The folder of the fake image store. */
export const FAKE_IMAGES_FOLDER = '/state/images';

/** A device's subscription whose endpoint ends in `name`. */
export const fakeSubscription = (name: string): PushSubscription => ({
  endpoint: `https://push.example/${name}`,
  keys: { p256dh: `p256dh-${name}`, auth: `auth-${name}` },
});

const pushStore = <A>(state: FakeState['Service'], result: () => A) =>
  state.pushStoreFailure === undefined
    ? Effect.sync(result)
    : Effect.fail(new PushStoreError({ reason: state.pushStoreFailure }));

const taskStartsStore = <A>(state: FakeState['Service'], result: () => A) =>
  state.taskStartsFailure === undefined
    ? Effect.sync(result)
    : Effect.fail(new TaskStartsStoreError({ reason: state.taskStartsFailure }));

const pushSubscriptions = (state: FakeState['Service']): PushSubscriptions['Service'] => ({
  list: Effect.suspend(() => pushStore(state, () => [...state.pushSubscriptions])),
  save: (subscription) =>
    Effect.suspend(() =>
      pushStore(state, () => {
        const others = state.pushSubscriptions.filter(
          (kept) => kept.endpoint !== subscription.endpoint,
        );
        state.pushSubscriptions = [...others, subscription];
      }),
    ),
  remove: (endpoint) =>
    Effect.suspend(() =>
      state.pushRemoveFailure !== undefined
        ? Effect.fail(new PushStoreError({ reason: state.pushRemoveFailure }))
        : pushStore(state, () => {
            state.pushSubscriptions = state.pushSubscriptions.filter(
              (kept) => kept.endpoint !== endpoint,
            );
          }),
    ),
});

// Ids count up, padded to the store's id shape.
const images = (state: FakeState['Service']): ImagesOutbound['Service'] => ({
  folder: FAKE_IMAGES_FOLDER,
  save: (image) =>
    Effect.gen(function* () {
      const id = `image${'a'.repeat(20)}${String.fromCharCode(97 + state.images.size)}`;
      state.images.set(id, { ...image, savedAt: yield* Clock.currentTimeMillis });
      return id;
    }),
  path: (id) =>
    Effect.sync(() => {
      const image = state.images.get(id);
      return image === undefined
        ? Option.none()
        : Option.some(`${FAKE_IMAGES_FOLDER}/${id}.${image.kind === 'png' ? 'png' : 'jpg'}`);
    }),
  link: (id) =>
    Effect.sync(() => {
      if (!state.images.has(id) || state.tailnetAddress === undefined) return Option.none();
      state.linkedImages.add(id);
      return Option.some(`${state.tailnetAddress}/api/v1/images/${id}`);
    }),
  read: (id) =>
    Effect.sync(() =>
      Option.map(Option.fromNullishOr(state.images.get(id)), ({ kind, bytes }) => ({
        kind,
        bytes,
      })),
    ),
  removeOlderThan: (epochMillis) =>
    Effect.sync(() => {
      let removed = 0;
      for (const [id, image] of state.images) {
        if (image.savedAt < epochMillis && !state.linkedImages.has(id)) {
          state.images.delete(id);
          removed += 1;
        }
      }
      return removed;
    }),
});

const gitea = (state: FakeState['Service']) => {
  const request = <A, E = never>(
    call: string,
    result: () => Effect.Effect<A, E>,
  ): Effect.Effect<A, E | ForgeNotReachableError | ForgeUnavailableError> =>
    Effect.suspend((): Effect.Effect<A, E | ForgeNotReachableError | ForgeUnavailableError> => {
      if (!state.giteaConfigured) {
        return Effect.fail(new ForgeNotReachableError({ reason: 'tea has no login for gitea.' }));
      }
      state.giteaCalls.push(call);
      return state.giteaFailure === undefined
        ? result()
        : Effect.fail(new ForgeUnavailableError({ reason: state.giteaFailure }));
    });
  return ForgeOutbound.of({
    // The fake's one forge host is `gitea`; any other host has no forge (spec 067).
    repositoryOf: (remoteUrl) =>
      Effect.sync((): RepositoryFinding => {
        const remote = parseRemote(remoteUrl);
        if (remote === undefined) {
          return {
            _tag: 'NoForge',
            host: undefined,
            reason: 'not-a-repository',
            message: undefined,
          };
        }
        // `gitea` is the app's Gitea, `gitlab.test` a GitLab glab is logged in to, and
        // `github.test` a GitHub gh is logged in to.
        const forge =
          remote.host === 'gitea'
            ? 'gitea'
            : remote.host === 'gitlab.test'
              ? 'gitlab'
              : remote.host === 'github.test'
                ? 'github'
                : undefined;
        return forge !== undefined
          ? {
              _tag: 'Found',
              repository: {
                forge,
                host: remote.host,
                owner: forge === 'gitlab' ? remote.namespace : remote.owner,
                name: remote.name,
                url: `http://${forge}.test/${forge === 'gitlab' ? remote.namespace : remote.owner}/${remote.name}`,
              },
              user: 'smotastic',
            }
          : {
              _tag: 'NoForge',
              host: remote.host,
              reason: 'unknown-host',
              message: `No forge CLI on this machine has a login for ${remote.host}.`,
            };
      }),
    refresh: Effect.sync(() => {
      state.forgeRefreshes += 1;
    }),
    defaultBranch: ({ owner, name }) =>
      request(`defaultBranch ${owner}/${name}`, () =>
        Effect.succeed(
          Option.map(
            Option.fromNullishOr(state.giteaRepositories.get(`${owner}/${name}`)),
            (repository) => repository.defaultBranch,
          ),
        ),
      ),
    repositoryDescription: ({ owner, name }) =>
      request(`repositoryDescription ${owner}/${name}`, () =>
        Effect.succeed(Option.fromNullishOr(state.descriptions.get(`${owner}/${name}`))),
      ),
    fileText: ({ owner, name }, ref, path) =>
      request(`fileText ${owner}/${name} ${ref} ${path}`, () => {
        const repository = state.giteaRepositories.get(`${owner}/${name}`);
        return Effect.succeed(
          repository?.defaultBranch === ref
            ? Option.fromNullishOr(repository.files.get(path))
            : Option.none(),
        );
      }),
    entryNames: ({ owner, name }, ref, path) =>
      request(`entryNames ${owner}/${name} ${ref} ${path}`, () => {
        const repository = state.giteaRepositories.get(`${owner}/${name}`);
        if (repository?.defaultBranch !== ref) return Effect.succeed([]);
        const names = [...repository.files.keys()].flatMap((file) =>
          file === path
            ? [file.split('/').at(-1) ?? file]
            : file.startsWith(`${path}/`)
              ? [file.slice(path.length + 1).split('/')[0] ?? '']
              : [],
        );
        return Effect.succeed([...new Set(names)]);
      }),
    pushRuns: ({ owner, name }, branch) =>
      request(`pushRuns ${owner}/${name} ${branch}`, () => {
        const repository = state.giteaRepositories.get(`${owner}/${name}`);
        return Effect.succeed(
          repository?.defaultBranch === branch
            ? Option.fromNullishOr(repository.runs)
            : Option.none(),
        );
      }),
    tagRun: ({ owner, name }, workflow, tag) =>
      request(`tagRun ${owner}/${name} ${workflow} ${tag}`, () =>
        state.tagRunFailure === undefined
          ? Effect.succeed(
              Option.fromNullishOr(state.tagRuns.get(`${owner}/${name} ${workflow} ${tag}`)),
            )
          : Effect.fail(new ForgeUnavailableError({ reason: state.tagRunFailure })),
      ),
    commitStatus: ({ owner, name }, sha) =>
      request(`commitStatus ${owner}/${name} ${sha}`, () =>
        Effect.succeed(
          Option.some({
            state: state.commitStatuses.get(`${owner}/${name} ${sha}`) ?? 'success',
            failedRun: state.failedRuns.get(`${owner}/${name} ${sha}`),
          }),
        ),
      ),
    openIssues: ({ owner, name }) =>
      request(`openIssues ${owner}/${name}`, () =>
        Effect.succeed([...(state.issues.get(`${owner}/${name}`) ?? [])]),
      ),
    issue: ({ owner, name }, number) =>
      request(`issue ${owner}/${name} ${number}`, () => {
        const found = state.issues
          .get(`${owner}/${name}`)
          ?.find((issue) => issue.number === number);
        return found === undefined
          ? Effect.fail(new IssueNotFoundError({ number }))
          : Effect.succeed<Issue>(found);
      }),
    closeIssue: ({ owner, name }, number) =>
      request(`closeIssue ${owner}/${name} ${number}`, () => {
        const issues = state.issues.get(`${owner}/${name}`) ?? [];
        const index = issues.findIndex((issue) => issue.number === number);
        const found = issues[index];
        if (found === undefined) return Effect.fail(new IssueNotFoundError({ number }));
        issues[index] = { ...found, state: 'closed' };
        return Effect.void;
      }),
    markInProgress: ({ owner, name }, number) =>
      request<void, IssueNotFoundError | ForgeUnavailableError>(
        `markInProgress ${owner}/${name} ${number}`,
        () => {
          if (state.giteaMarkFailure !== undefined) {
            return Effect.fail(new ForgeUnavailableError({ reason: state.giteaMarkFailure }));
          }
          const issues = state.issues.get(`${owner}/${name}`) ?? [];
          const index = issues.findIndex((issue) => issue.number === number);
          const found = issues[index];
          if (found === undefined) return Effect.fail(new IssueNotFoundError({ number }));
          issues[index] = { ...found, labels: [...found.labels, IN_PROGRESS_LABEL] };
          return Effect.void;
        },
      ),
    createIssue: ({ owner, name }, { title, body }) =>
      request(`createIssue ${owner}/${name} ${JSON.stringify({ title, body })}`, () =>
        Effect.sync(() => {
          const key = `${owner}/${name}`;
          const issues = state.issues.get(key) ?? [];
          const number = Math.max(0, ...issues.map((issue) => issue.number)) + 1;
          const url = `http://gitea.test/${key}/issues/${number}`;
          state.issues.set(key, [
            ...issues,
            { number, title, body, labels: [], updatedAt: 0, url, state: 'open', pull: false },
          ]);
          return { number, url };
        }),
      ),
    updateIssue: ({ owner, name }, number, { title, body }) =>
      request<void, IssueNotFoundError | ForgeUnavailableError>(
        `updateIssue ${owner}/${name} ${number} ${JSON.stringify({ title, body })}`,
        () => {
          if (state.giteaUpdateFailure !== undefined) {
            return Effect.fail(new ForgeUnavailableError({ reason: state.giteaUpdateFailure }));
          }
          const issues = state.issues.get(`${owner}/${name}`) ?? [];
          const index = issues.findIndex((issue) => issue.number === number);
          const found = issues[index];
          if (found === undefined) return Effect.fail(new IssueNotFoundError({ number }));
          issues[index] = { ...found, title, body };
          return Effect.void;
        },
      ),
    pullRequestOf: (address) =>
      Effect.sync((): PullRequestAddress => {
        if (!URL.canParse(address)) return { _tag: 'NotAPullRequest' };
        const url = new URL(address);
        if (url.hostname !== 'gitea.test') return { _tag: 'OtherHost' };
        return Option.match(parsePullRequestPath(url.pathname), {
          onNone: () => ({ _tag: 'NotAPullRequest' }) as const,
          onSome: (name) =>
            ({ _tag: 'PullRequest', ref: { forge: 'gitea', host: 'gitea', ...name } }) as const,
        });
      }),
    pullRequest: (ref) =>
      request(`pullRequest ${pullRequestKey(ref)}`, () => {
        const found = state.pullRequests.get(pullRequestKey(ref));
        return found === undefined
          ? Effect.fail(new PullRequestNotFoundError(ref))
          : Effect.succeed<PullRequestInfo>({
              title: found.title,
              state: found.state,
              url: found.url,
              ...(found.mergeCommit === undefined ? {} : { mergeCommit: found.mergeCommit }),
            });
      }),
    pullRequestDiff: (ref) =>
      request(`pullRequestDiff ${pullRequestKey(ref)}`, () => {
        const found = state.pullRequests.get(pullRequestKey(ref));
        return found === undefined
          ? Effect.fail(new PullRequestNotFoundError(ref))
          : Effect.succeed(Option.fromNullishOr(found.diff));
      }),
    pullRequestFiles: (ref) =>
      request(`pullRequestFiles ${pullRequestKey(ref)}`, () => {
        const found = state.pullRequests.get(pullRequestKey(ref));
        return found === undefined
          ? Effect.fail(new PullRequestNotFoundError(ref))
          : Effect.succeed(found.files);
      }),
    attachImage: ({ owner, name }, number, image) =>
      request<string, IssueNotFoundError | ForgeUnavailableError>(
        `attachImage ${owner}/${name} ${number} ${image.name}`,
        () => {
          if (state.giteaRefusedImages.has(image.name)) {
            return Effect.fail(
              new ForgeUnavailableError({ reason: `Gitea refused ${image.name} (422).` }),
            );
          }
          const found = state.issues
            .get(`${owner}/${name}`)
            ?.some((issue) => issue.number === number);
          return found === true
            ? Effect.succeed(`http://gitea.test/attachments/${number}/${image.name}`)
            : Effect.fail(new IssueNotFoundError({ number }));
        },
      ),
    releases: ({ owner, name }) =>
      request(`releases ${owner}/${name}`, () =>
        Effect.succeed([...(state.releases.get(`${owner}/${name}`) ?? [])]),
      ),
    releaseAsset: ({ owner, name }, tag, asset, maxBytes) =>
      request(`releaseAsset ${owner}/${name} ${tag} ${asset}`, () =>
        Effect.succeed(
          Option.filter(
            Option.fromNullishOr(state.releaseAssets.get(`${owner}/${name}@${tag}/${asset}`)),
            (bytes) => bytes.length <= maxBytes,
          ),
        ),
      ),
  });
};

/** How the fakes key a pull request: `<owner>/<name>#<number>`. */
export const pullRequestKey = ({ owner, name, number }: PullRequestRef): string =>
  `${owner}/${name}#${number}`;

/** An open issue of `owner/app` with plain defaults. */
export const fakeIssue = (overrides: Partial<Issue> & Pick<Issue, 'number'>): Issue => ({
  title: `Issue ${overrides.number}`,
  body: '',
  labels: [],
  updatedAt: 0,
  url: `http://gitea.test/owner/app/issues/${overrides.number}`,
  state: 'open',
  pull: false,
  ...overrides,
});

/** Every outbound port as a fake, plus `FakeState` to arrange and inspect them. */
// The mission bot: it records every call, and fails them all when it has no token or a failure.
const missionBot = (fake: FakeState['Service']): MissionBotOutbound['Service'] => {
  const call = (line: string) =>
    Effect.suspend(() => {
      if (!fake.bot.configured) {
        return Effect.fail(
          new MissionBotError({
            reason:
              'Missions have no bot token: set the mission bot token of the forge host in Settings.',
          }),
        );
      }
      if (fake.bot.failure !== undefined) {
        return Effect.fail(new MissionBotError({ reason: fake.bot.failure }));
      }
      fake.bot.calls.push(line);
      return Effect.void;
    });
  const name = (repository: RepositoryName) => `${repository.owner}/${repository.name}`;
  return {
    get configured() {
      return fake.bot.configured;
    },
    configuredFor: (repository) =>
      fake.bot.configured && !fake.bot.noTokenHosts.has(repository.host),
    settingsPath: '/release/mission/claude-settings.json',
    facts: (repository) =>
      Effect.sync(() =>
        !fake.bot.configured || fake.bot.noTokenHosts.has(repository.host)
          ? { _tag: 'NoToken' as const, host: repository.host }
          : {
              _tag: 'Read' as const,
              canPush: !fake.bot.noPush.has(name(repository)),
              canWriteIssues: !fake.bot.noIssueWrite.has(name(repository)),
            },
      ),
    setLane: (repository, number, lane) => call(`setLane ${name(repository)} ${number} ${lane}`),
    relabel: (repository, number, add, _style, remove) =>
      call(`relabel ${name(repository)} ${number} +${add} -${remove.join(',')}`),
    markInProgress: (repository, number) => call(`markInProgress ${name(repository)} ${number}`),
    unmarkInProgress: (repository, number) =>
      call(`unmarkInProgress ${name(repository)} ${number}`),
    comment: (repository, number, body) => call(`comment ${name(repository)} ${number} ${body}`),
    prepareWorktree: (path, repository) => call(`prepareWorktree ${name(repository)} ${path}`),
    pushTag: (repository, tag, target) =>
      fake.bot.refusedTags.has(tag)
        ? Effect.fail(new MissionBotError({ reason: `${tag} is refused.` }))
        : call(`pushTag ${name(repository)} ${tag} ${target}`),
    openIssue: (repository, issue) =>
      Effect.map(call(`openIssue ${name(repository)} ${issue.title}`), () => {
        fake.bot.openedIssues.push(issue);
        return 900 + fake.bot.calls.length;
      }),
    closeIssue: (repository, number, body) =>
      call(`closeIssue ${name(repository)} ${number} ${body}`),
  };
};

// The memory core: entries in memory; a write keeps its change unless it fails before the commit.
const identify = (
  fake: FakeState['Service'],
  host: GitHost,
  address: RepositoryAddress,
  token: Redacted.Redacted<string>,
) =>
  Effect.suspend(() => {
    const user = fake.gitHostUsers.get(Redacted.value(token));
    return user === undefined
      ? Effect.fail(new GitHostRefusedError({ reason: `${gitHostName(host)} refused the token.` }))
      : Effect.succeed(user);
  }).pipe(Effect.annotateLogs({ repository: address.path }));

const memoryCore = (fake: FakeState['Service']): MemoryCoreOutbound['Service'] => ({
  get configured() {
    return fake.memoryCore.configured;
  },
  connection: Effect.sync(() => ({
    status: fake.memoryCore.status,
    author: fake.memoryCore.author,
  })),
  use: (target) =>
    Effect.sync(() => {
      const core = fake.memoryCore;
      core.local = target === 'local';
      core.remote = target === 'local' ? undefined : target;
      core.configured = target !== undefined;
      core.status =
        target === undefined
          ? { state: 'none' }
          : target === 'local'
            ? { state: 'local' }
            : { state: 'unchecked' };
      core.author = target === 'local' ? LOCAL_AUTHOR : undefined;
    }),
  connectLocal: (persist) =>
    Effect.gen(function* () {
      yield* persist;
      const core = fake.memoryCore;
      core.local = true;
      core.remote = undefined;
      core.configured = true;
      core.status = { state: 'local' };
      core.author = LOCAL_AUTHOR;
    }),
  connect: (remote, persist) =>
    Effect.gen(function* () {
      const core = fake.memoryCore;
      const user = yield* identify(fake, remote.host, remote.address, remote.token);
      if (core.unreachable !== undefined) {
        return yield* new MemoryCoreError({ reason: core.unreachable });
      }
      const moves =
        core.local ||
        (core.remote !== undefined &&
          !isSameRepository(core.remote.address.cloneUrl, remote.address.cloneUrl));
      if (moves && core.moveRefused !== undefined) {
        return yield* new MemoryCoreMoveRefusedError({ reason: core.moveRefused });
      }
      yield* persist;
      const author = commitAuthor(remote.host, remote.address.serverHost, user);
      const at = new Date(yield* Clock.currentTimeMillis).toISOString();
      core.remote = remote;
      core.local = false;
      core.configured = true;
      core.status = { state: 'connected', user: user.login, at };
      core.author = author;
      return { user, author };
    }),
  entries: () =>
    Effect.suspend(() => {
      if (!fake.memoryCore.configured) return Effect.fail(new MemoryCoreNotConfiguredError());
      const entries = [...fake.memoryCore.entries.values()];
      const idsOf = (kind: Entry['kind']) =>
        new Set([
          ...entries.filter((entry) => entry.kind === kind).map((entry) => entry.id),
          ...fake.memoryCore.unreadable,
        ]);
      return Effect.succeed({ entries, fileIds: idsOf('todo'), noteFileIds: idsOf('note') });
    }),
  history: (limit) =>
    Effect.suspend(
      (): Effect.Effect<
        ReadonlyArray<MemoryCoreCommit>,
        MemoryCoreError | MemoryCoreNotConfiguredError
      > => {
        const core = fake.memoryCore;
        if (!core.configured) return Effect.fail(new MemoryCoreNotConfiguredError());
        if (core.failure !== undefined) {
          return Effect.fail(new MemoryCoreError({ reason: core.failure }));
        }
        return Effect.succeed(core.history.slice(0, limit));
      },
    ),
  write: ({ entries, removed = [] }, message) =>
    Effect.suspend(
      (): Effect.Effect<
        void,
        MemoryCoreError | MemoryCoreNotConfiguredError | MemoryCorePushError
      > => {
        const core = fake.memoryCore;
        if (!core.configured) return Effect.fail(new MemoryCoreNotConfiguredError());
        if (core.failure !== undefined) {
          return Effect.fail(new MemoryCoreError({ reason: core.failure }));
        }
        for (const entry of entries) core.entries.set(entry.id, entry);
        for (const gone of removed) {
          if (core.entries.get(gone.id)?.kind === gone.kind) core.entries.delete(gone.id);
        }
        const ids = [...entries, ...removed].map((entry) => entry.id);
        if (ids.length > 0) core.commits.push({ message, ids });
        return core.pushFailure === undefined
          ? Effect.void
          : Effect.fail(new MemoryCorePushError({ reason: core.pushFailure }));
      },
    ),
});

/** The Activity events the fake logbook holds, oldest first. */
export const activityIn = (fake: FakeState['Service']): ReadonlyArray<ActivityEvent> =>
  fake.logbook.flatMap((entry) => {
    const event = activityOfEntry(entry);
    return event === undefined ? [] : [event];
  });

const logbookRead = <A>(fake: FakeState['Service'], read: () => A) =>
  Effect.suspend(() =>
    fake.logbookFailure === undefined
      ? Effect.succeed(read())
      : Effect.fail(new LogbookStoreError({ reason: fake.logbookFailure })),
  );

const newestFirst = (entries: ReadonlyArray<LogbookEntry>) =>
  [...entries].sort((a, b) => b.seq - a.seq);

const logbook = (fake: FakeState['Service']): LogbookOutbound['Service'] => ({
  get setUp() {
    return fake.logbookSetUp;
  },
  append: (entries) =>
    logbookRead(fake, () => {
      for (const entry of entries) fake.logbook.push({ ...entry, seq: fake.logbook.length + 1 });
    }).pipe(Effect.tap(() => PubSub.publish(fake.logbookAppended, entries))),
  page: ({ planet, kind, before, limit }) =>
    logbookRead(fake, () =>
      newestFirst(fake.logbook)
        .filter(
          (entry) =>
            (planet === undefined || entry.planet === planet) &&
            (kind === undefined || entry.kind === kind) &&
            (before === undefined || entry.seq < before),
        )
        .slice(0, limit),
    ),
  lastPreflight: (planet) =>
    logbookRead(fake, () => {
      const last = newestFirst(fake.logbook).find(
        (entry) => entry.kind === 'preflight' && entry.planet === planet,
      );
      return last?.type === 'go' || last?.type === 'no-go' ? last.type : undefined;
    }),
  agentEvents: (since, limit) =>
    logbookRead(fake, () =>
      newestFirst(fake.logbook)
        .filter((entry) => entry.at >= since)
        .flatMap((entry) => {
          const event = activityOfEntry(entry);
          return event === undefined ? [] : [event];
        })
        .slice(0, limit),
    ),
  appended: Stream.fromPubSub(fake.logbookAppended),
});

export const fakeLayer = () => {
  const state = Layer.effect(
    FakeState,
    Effect.gen(function* () {
      return {
        agents: [],
        workspaces: [...fakeWorkspaces],
        screens: new Map(),
        frozenScreens: new Set(),
        screenReadsFailAfterInput: false,
        conversations: new Map(),
        subagentMetas: new Map(),
        rejects: new Map(),
        available: true,
        multiplexer: 'herdr',
        calls: [],
        herdrChanges: yield* PubSub.unbounded<void>(),
        conversationAppends: yield* PubSub.unbounded<{
          readonly session: string;
          readonly entries: ReadonlyArray<ConversationEntry>;
        }>(),
        seen: new Set(),
        seenChanges: yield* PubSub.unbounded<void>(),
        history: new Map(),
        planets: [{ name: 'app', path: '/work/app' }],
        rootReads: 0,
        registry: undefined,
        registryChanges: yield* PubSub.unbounded<void>(),
        registryFailure: undefined,
        gitCalls: [],
        bases: new Map([['app', 'origin/master']]),
        branches: new Set(),
        badBranchNames: new Set(),
        started: { status: 'idle', ready: true },
        unready: new Set(),
        unanswered: new Set(),
        onCloseWorkspace: Effect.void,
        origins: new Map([['app', 'gitea:owner/app.git']]),
        tailnetAddress: 'https://comms.test',
        linkedImages: new Set(),
        worktrees: new Map([['app', [{ path: '/work/app', branch: 'master' }]]]),
        changed: new Set(),
        refusedRemovals: new Set(),
        issues: new Map(),
        releases: new Map(),
        releaseAssets: new Map(),
        giteaConfigured: true,
        forgeRefreshes: 0,
        giteaFailure: undefined,
        giteaRepositories: new Map(),
        giteaMarkFailure: undefined,
        giteaUpdateFailure: undefined,
        giteaRefusedImages: new Set(),
        descriptions: new Map(),
        giteaCalls: [],
        pullRequests: new Map(),
        attachedLists: {},
        taskStarts: new Map(),
        taskStartsFailure: undefined,
        attachedListsFailure: undefined,
        attachedListsLoadFailure: undefined,
        code: new Map(),
        codeCalls: [],
        codeFailure: undefined,
        codeWait: undefined,
        notSetUp: undefined,
        seesImages: true,
        brainstormModels: undefined,
        script: [],
        turns: [],
        storedBrainstorm: undefined,
        saves: 0,
        saveDies: undefined,
        images: new Map(),
        logbook: [],
        logbookSetUp: true,
        logbookFailure: undefined,
        logbookAppended: yield* PubSub.unbounded<ReadonlyArray<StampedLogbookEntry>>(),
        pushSubscriptions: [],
        pushPublicKey: 'BFakePublicKey',
        pushStoreFailure: undefined,
        pushRemoveFailure: undefined,
        pushes: [],
        goneEndpoints: new Set(),
        memoryCore: {
          configured: true,
          entries: new Map(),
          unreadable: new Set(),
          commits: [],
          history: [],
          failure: undefined,
          pushFailure: undefined,
          remote: undefined,
          local: false,
          status: { state: 'unchecked' },
          author: undefined,
          unreachable: undefined,
          moveRefused: undefined,
        },
        memoryCoreSetting: undefined,
        memoryCoreSettingFailure: undefined,
        memoryCoreSettingSaveFailure: undefined,
        memoryCoreFacts: {
          appGiteaUrl: 'http://localhost:3000',
          missionBotToken: Redacted.make('bot-token'),
        },
        gitHostUsers: new Map(),
        quickReplies: undefined,
        quickRepliesFailure: undefined,
        speech: { available: true, text: '', failure: undefined, clips: [] },
        autopilot: EMPTY_AUTOPILOT,
        usageLimits: new Map(),
        limitReports: [],
        modelDefaults: {},
        modelSettingsFail: false,
        piModels: [],
        missions: EMPTY_MISSIONS,
        missionsFailure: undefined,
        bot: {
          configured: true,
          noTokenHosts: new Set(),
          noPush: new Set(),
          noIssueWrite: new Set(),
          failure: undefined,
          refusedTags: new Set(),
          calls: [],
          openedIssues: [],
        },
        deploy: {
          configured: true,
          checks: new Map(),
          started: [],
          results: new Map(),
          startFailure: undefined,
          ended: new Set(),
        },
        commitStatuses: new Map(),
        failedRuns: new Map(),
        releaseGit: new Map(),
        tagRuns: new Map(),
        tagRunFailure: undefined,
      };
    }),
  );
  const ports = Layer.effectContext(
    Effect.gen(function* () {
      const fake = yield* FakeState;
      return Context.make(MultiplexerOutbound, herdr(fake))
        .pipe(
          Context.add(ConversationOutbound, conversations(fake)),
          Context.add(RepositoriesOutbound, planets(fake)),
          Context.add(ForgeOutbound, gitea(fake)),
          Context.add(PlanetsOutbound, {
            load: Effect.sync(() =>
              fake.registry === 'none'
                ? Option.none<PlanetRegistry>()
                : Option.some(
                    fake.registry ?? {
                      planets: fake.planets.map(({ name }) => ({
                        name,
                        autonomy: 'manual' as const,
                      })),
                    },
                  ),
            ),
            save: (registry) =>
              Effect.suspend(() =>
                fake.registryFailure === undefined
                  ? Effect.sync(() => void (fake.registry = registry)).pipe(
                      Effect.andThen(PubSub.publish(fake.registryChanges, undefined)),
                      Effect.asVoid,
                    )
                  : Effect.fail(new PlanetsStoreError({ reason: fake.registryFailure })),
              ),
            changes: Stream.fromPubSub(fake.registryChanges),
          }),
          Context.add(AgentRuntime, {
            get notSetUp() {
              return Option.fromNullishOr(fake.notSetUp);
            },
            get seesImages() {
              return fake.seesImages;
            },
            get models() {
              return fake.brainstormModels;
            },
            runTurn: (turn) => scriptedTurn({ turns: fake.script, received: fake.turns }, turn),
          }),
          Context.add(BrainstormStoreOutbound, {
            load: Effect.sync(() => Option.fromNullishOr(fake.storedBrainstorm)),
            save: (brainstorm) =>
              fake.saveDies?.(brainstorm) === true
                ? Effect.die('The disk is full.')
                : Effect.sync(() => {
                    fake.storedBrainstorm = brainstorm;
                    fake.saves += 1;
                  }),
          }),
          Context.add(ImagesOutbound, images(fake)),
          Context.add(LogbookOutbound, logbook(fake)),
          Context.add(PushSubscriptions, pushSubscriptions(fake)),
          Context.add(PushKeys, {
            publicKey: Effect.suspend(() => pushStore(fake, () => fake.pushPublicKey)),
          }),
          Context.add(PushSender, {
            send: (subscription, notification) =>
              Effect.gen(function* () {
                if (fake.goneEndpoints.has(subscription.endpoint)) return 'gone' as const;
                const at = yield* Clock.currentTimeMillis;
                fake.pushes.push({ endpoint: subscription.endpoint, notification, at });
                return 'sent' as const;
              }),
          }),
          Context.add(MemoryCoreOutbound, memoryCore(fake)),
          Context.add(TaskStartsOutbound, {
            load: Effect.suspend(() => taskStartsStore(fake, () => [...fake.taskStarts.values()])),
            put: (start) =>
              Effect.suspend(() =>
                taskStartsStore(fake, () => void fake.taskStarts.set(start.folder, start)),
              ),
            forget: (folder) =>
              Effect.suspend(() =>
                taskStartsStore(fake, () => void fake.taskStarts.delete(folder)),
              ),
          }),
          Context.add(PullRequestsOutbound, {
            load: Effect.suspend(() => {
              const reason = fake.attachedListsFailure ?? fake.attachedListsLoadFailure;
              return reason === undefined
                ? Effect.succeed(fake.attachedLists)
                : Effect.fail(new PullRequestsStoreError({ reason }));
            }),
            save: (lists) =>
              Effect.suspend(() =>
                fake.attachedListsFailure === undefined
                  ? Effect.sync(() => {
                      fake.attachedLists = lists;
                      fake.attachedListsLoadFailure = undefined;
                    })
                  : Effect.fail(new PullRequestsStoreError({ reason: fake.attachedListsFailure })),
              ),
          }),
          Context.add(QuickRepliesOutbound, {
            load: Effect.suspend(() =>
              fake.quickRepliesFailure === undefined
                ? Effect.succeed(Option.fromNullishOr(fake.quickReplies))
                : Effect.fail(new QuickRepliesStoreError({ reason: fake.quickRepliesFailure })),
            ),
            save: (replies) =>
              Effect.suspend(() =>
                fake.quickRepliesFailure === undefined
                  ? Effect.sync(() => void (fake.quickReplies = replies))
                  : Effect.fail(new QuickRepliesStoreError({ reason: fake.quickRepliesFailure })),
              ),
          }),
          Context.add(SeenOutbound, {
            seen: Effect.sync(() => new Set(fake.seen)),
            markSeen: (key) =>
              Effect.suspend(() => {
                fake.seen.add(key);
                return PubSub.publish(fake.seenChanges, undefined);
              }).pipe(Effect.asVoid),
            changes: Stream.fromPubSub(fake.seenChanges),
          }),
          Context.add(MissionsOutbound, {
            load: Effect.sync(() => fake.missions),
            save: (file) =>
              Effect.suspend(() =>
                fake.missionsFailure === undefined
                  ? Effect.sync(() => void (fake.missions = file))
                  : Effect.fail(new MissionsStoreError({ reason: fake.missionsFailure })),
              ),
          }),
          Context.add(MissionBotOutbound, missionBot(fake)),
          Context.add(DeployOutbound, {
            get configured() {
              return fake.deploy.configured;
            },
            check: (app) =>
              Effect.sync(() => ({
                app,
                ...(fake.deploy.configured
                  ? (fake.deploy.checks.get(app) ?? { ready: true, reason: `${app} is ready.` })
                  : {
                      ready: false,
                      reason: 'The server has no deploy script (COMMS_DEPLOY_SCRIPT).',
                    }),
              })),
            start: (job) =>
              Effect.suspend(() =>
                fake.deploy.startFailure === undefined
                  ? Effect.sync(() => ({ pid: 5000 + fake.deploy.started.push(job) }))
                  : Effect.fail(new DeployError({ reason: fake.deploy.startFailure })),
              ),
            running: (pid) => Effect.sync(() => !fake.deploy.ended.has(pid)),
            result: (id) => Effect.sync(() => Option.fromNullishOr(fake.deploy.results.get(id))),
          }),
          Context.add(StatusHistoryOutbound, {
            get: (paneId) => Effect.sync(() => Option.fromNullishOr(fake.history.get(paneId))),
            set: (paneId, mark) => Effect.sync(() => void fake.history.set(paneId, mark)),
          }),
        )
        .pipe(
          // A pipe takes at most 20 steps; the ports of spec 038 go on here.
          Context.add(GitHostOutbound, {
            identify: (host, address, token) => identify(fake, host, address, token),
          }),
          Context.add(MemoryCoreSettingsOutbound, {
            get facts() {
              return fake.memoryCoreFacts;
            },
            load: Effect.suspend(() =>
              fake.memoryCoreSettingFailure === undefined
                ? Effect.succeed(Option.fromNullishOr(fake.memoryCoreSetting))
                : Effect.fail(
                    new MemoryCoreSettingsStoreError({ reason: fake.memoryCoreSettingFailure }),
                  ),
            ),
            save: (setting) =>
              Effect.suspend(() => {
                const failure = fake.memoryCoreSettingFailure ?? fake.memoryCoreSettingSaveFailure;
                return failure === undefined
                  ? Effect.sync(() => void (fake.memoryCoreSetting = setting))
                  : Effect.fail(new MemoryCoreSettingsStoreError({ reason: failure }));
              }),
          }),
          Context.add(AutopilotOutbound, {
            load: Effect.sync(() => fake.autopilot),
            save: (file) => Effect.sync(() => void (fake.autopilot = file)),
          }),
          Context.add(UsageLimitsOutbound, {
            limits: Effect.sync(() => new Map(fake.usageLimits)),
            reports: Effect.sync(() => [...fake.limitReports]),
          }),
          Context.add(ModelSettingsOutbound, {
            load: Effect.suspend(() =>
              fake.modelSettingsFail
                ? Effect.fail(new ModelSettingsStoreError({ reason: 'The file is broken.' }))
                : Effect.succeed(fake.modelDefaults),
            ),
            save: (defaults) =>
              Effect.suspend(() =>
                fake.modelSettingsFail
                  ? Effect.fail(new ModelSettingsStoreError({ reason: 'The disk is full.' }))
                  : Effect.sync(() => void (fake.modelDefaults = defaults)),
              ),
          }),
          Context.add(PiModelsOutbound, {
            list: Effect.sync(() => [...fake.piModels]),
          }),
        );
    }),
  );
  const transcriber = Layer.unwrap(
    Effect.gen(function* () {
      const fake = yield* FakeState;
      return layerFakeTranscriber(fake.speech);
    }),
  );
  return Layer.provideMerge(Layer.mergeAll(ports, transcriber), state);
};
