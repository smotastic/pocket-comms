import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { cleanup, configure, render } from '@testing-library/react';
import { MicrophoneProvider, type Microphone } from '@smotastic/pocket-design';
import {
  idleUpdateController,
  UpdateContext,
  type UpdateController,
} from '@smotastic/pocket-design/update';
import { fakeMicrophone } from '@smotastic/pocket-design/testing';
import {
  RequestError,
  type ActivityView,
  type LogbookEntryView,
  type AttachedPullRequestView,
  type PullRequestChangesView,
  type PullRequestRef,
  type AgentEventView,
  type AgentView,
  type BrainstormEventView,
  type BrainstormStateView,
  type CommsClient,
  type IssueListView,
  type IssueTaskCreatedView,
  type Key,
  type NewTask,
  type OverviewStateView,
  type OverviewView,
  type PlanetView,
  type PreflightView,
  type MissionsView,
  type AutopilotView,
  type AutopilotSettingsView,
  type ProposalDecision,
  type SubagentEventView,
  type SubagentView,
  type TaskCreatedView,
  type TodoView,
  type MemoryTodoRowView,
  type NoteView,
  type MemoryChangeView,
  type InvestigationStartedView,
  type TaskStartSend,
  type TaskStartSentView,
  type TaskStartView,
  type AgentToStart,
  type ConversationView,
  type MemoryCoreSettingRequestView,
  type InstanceSettingsView,
  type MissionBotTokensView,
  type BuddyTokensView,
  type ToolTokensView,
  type HomeListenerView,
  type InstanceSettingsChangeView,
  type MemoryCoreSettingsView,
  type ModelSettingsView,
  type ModelDefaultsView,
  type AgentUsageView,
  type OverallUsageView,
} from './comms-client.js';
import type {
  DevicePush,
  DevicePushState,
  PushSubscriptionView,
} from '@smotastic/pocket-push/browser';
import { ImageHandlingContext, UnreadableImageError, type ImageHandling } from './attachments.js';
import { DevicePushContext } from './notifications.js';
import { createAppRouter } from './router.js';

// The kit loads its Markdown renderer lazily; on a cold CI runner that first import alone can take
// longer than the default one second a `findBy` waits.
configure({ asyncUtilTimeout: 5_000 });

/** How many entries the fake server puts on one logbook page. */
export const LOGBOOK_PAGE = 50;

/** An agent with plain defaults: an idle Claude agent named kirk, changed a minute ago. */
export const fakeAgent = (overrides: Partial<AgentView> = {}): AgentView => ({
  ref: 'kirk',
  paneId: 'w1:p1',
  name: 'kirk',
  kind: 'claude',
  format: 'claude',
  status: 'idle',
  title: 'Fix the build',
  cwd: '/work/app',
  workspace: 'app',
  planet: 'app',
  changedAt: Date.now() - 60_000,
  needsYou: false,
  background: [],
  ...overrides,
});

export interface FakeState {
  overview: OverviewView;
  /** Each agent's attached pull requests, by its ref. */
  readonly pullRequests: Map<string, Array<AttachedPullRequestView>>;
  /** Each pull request's changes, by `<owner>/<name>#<number>`, or a failure. */
  readonly pullRequestChanges: Map<string, PullRequestChangesView | RequestError>;
  readonly agents: Map<string, AgentView>;
  readonly conversations: Map<string, ConversationView>;
  /** The subagents of each agent, by `<ref>/<id>`. */
  readonly subagents: Map<string, SubagentView>;
  readonly screens: Map<string, string>;
  /** A failure for the next prompt, as the server would report it. */
  promptFailure?: string;
  /** A failure for the next typed text. */
  typeFailure?: string;
  /** Holds typed text on its way until it resolves, such as to see the page meanwhile. */
  typeGate?: Promise<void>;
  /** A failure for the next answer to a question, as the server would report it. */
  answerFailure?: RequestError;
  /** A failure for the next Chat about this, as the server would report it. */
  chatFailure?: RequestError;
  /** A failure for the next image upload. */
  uploadFailure?: string;
  /** Whether the server transcribes voice messages. */
  speechAvailable: boolean;
  /** What the next voice message is transcribed to, or a failure. */
  transcription: string | RequestError;
  /** Holds a transcription on its way until it resolves, such as to see the wait. */
  transcriptionGate?: Promise<void>;
  /** Holds a prompt on its way until it resolves. */
  promptGate?: Promise<void>;
  /** Holds a brainstorm message on its way until it resolves. */
  sendGate?: Promise<void>;
  planets: ReadonlyArray<PlanetView>;
  /** The repositories below the root that are not planets. */
  others: ReadonlyArray<string>;
  /** Each planet's preflight, or a failure; a planet without an entry is never done checking. */
  readonly preflights: Map<string, PreflightView | RequestError>;
  /** What the next task creation answers: the created worktree, or a failure. */
  created: TaskCreatedView | RequestError;
  /** Each planet's issues, or a failure; a planet without an entry has no Gitea remote. */
  readonly issues: Map<string, IssueListView | RequestError>;
  /** What the next Implement with Claude answers. */
  implemented: IssueTaskCreatedView | RequestError;
  /** A failure for the next close; without one the issue leaves its planet's list. */
  closeFailure?: RequestError;
  /** The failures of the next agent closes, in order; a close without one succeeds. */
  closeAgentFailures: Array<RequestError>;
  /** The brainstorm's state as the server holds it. */
  brainstorm: BrainstormStateView;
  /** The brainstorm's entries, numbered from 1, which a sheet that follows gets first. */
  brainstormLog: Array<BrainstormEventView & { readonly kind: 'entry' }>;
  /** A failure for the next brainstorm message or decision, as the server would report it. */
  brainstormFailure?: RequestError;
  /** The activity timeline as the server holds it, newest first. */
  activity: ActivityView;
  /** The logbook's entries as the server holds them, newest first, and whether it is set up. */
  logbook: Array<LogbookEntryView>;
  logbookSetUp: boolean;
  /** Every logbook page the app read, as its query. */
  readonly logbookReads: Array<{ planet?: string; kind?: string; before?: number }>;
  /** A failure for the next push subscription. */
  subscribeFailure?: RequestError;
  /** The owner's quick replies as the server keeps them. */
  quickReplies: ReadonlyArray<string>;
  /** A failure for the next save of the quick replies. */
  saveQuickRepliesFailure?: RequestError;
  /** Each agent's task start by its ref, and with `?issue` the one its issue's task makes. */
  readonly taskStarts: Map<string, TaskStartView>;
  /** What the next send of a task start answers, or a failure. */
  taskStartSent: TaskStartSentView | RequestError;
  /** What the next Start an agent here answers. */
  startedInWorktree: TaskCreatedView | RequestError;
  /** Mission Control as the server holds it. */
  missions: MissionsView;
  /** What the next send on a mission answers; without it the mission is queued. */
  missionFailure?: RequestError;
  /** What the next model change of a queued mission answers (spec 072); without it, the change. */
  missionModelFailure?: RequestError;
  /** Autopilot as the server holds it (spec 038). */
  autopilot: AutopilotView;
  /** The model defaults and models offered (spec 048). */
  modelSettings: ModelSettingsView;
  /** A failure for the next save of the model defaults, or the next model change. */
  saveModelDefaultsFailure?: RequestError;
  /** The memory core's setting and status (spec 056), and a failure for its next save. */
  memoryCoreSettings: MemoryCoreSettingsView;
  saveMemoryCoreSettingsFailure?: RequestError;
  /** The instance's settings, and a failure for their next change. */
  instanceSettings: InstanceSettingsView;
  missionBotTokens: MissionBotTokensView;
  buddyTokens: BuddyTokensView;
  toolTokens: ToolTokensView;
  homeListener: HomeListenerView;
  changeInstanceSettingsFailure?: RequestError;
  changeModelFailure?: RequestError;
  /** Each agent's usage by its ref; an agent without one has no conversation (404). */
  readonly agentUsage: Map<string, AgentUsageView>;
  /** The usage for the overview. */
  usage: OverallUsageView;
  /** Whether the instance has a memory core, and its to-dos by id (spec 051). */
  memoryCore: boolean;
  readonly todos: Map<string, TodoView>;
  /**
   * The memory core screen (spec 052): its rows per alert (by default one per to-do, with its
   * other firings counted), its notes by id, its changes, and why its reads fail.
   */
  memoryRows: ReadonlyArray<MemoryTodoRowView> | undefined;
  readonly notes: Map<string, NoteView>;
  changes: ReadonlyArray<MemoryChangeView>;
  memoryFailure: RequestError | undefined;
  /** What the next Investigate answers; it names the investigation in the to-do. */
  investigated: InvestigationStartedView | RequestError;
}

/**
 * A stand-in for the API that records every command. `emitOverview`, `emitAgent`,
 * `emitBrainstorm` and `emitActivity` push live events to the screens that follow them.
 */
export const fakeClient = (initial: Partial<FakeState> = {}) => {
  const state: FakeState = {
    overview: { needsYou: [], groups: [] },
    pullRequests: new Map(),
    pullRequestChanges: new Map(),
    agents: new Map(),
    conversations: new Map(),
    subagents: new Map(),
    screens: new Map(),
    planets: [
      { name: 'pocket-comms', open: true },
      { name: 'pocket-home', open: false },
    ],
    others: [],
    preflights: new Map(),
    created: { workspace: 'wK', branch: 'feat/x', path: '/worktrees/feat-x' },
    issues: new Map(),
    implemented: { workspace: 'wK', branch: 'feat/1-x', path: '/worktrees/feat-1-x' },
    closeAgentFailures: [],
    speechAvailable: false,
    transcription: 'dark mode for pocket-home',
    brainstorm: {
      _tag: 'Ready',
      answering: false,
      seesImages: true,
      images: [],
      voice: false,
    },
    brainstormLog: [],
    activity: { events: [] },
    logbook: [],
    logbookSetUp: true,
    logbookReads: [],
    quickReplies: ['Go ahead', 'Commit and open a PR'],
    taskStarts: new Map(),
    taskStartSent: { delivery: 'delivered' },
    startedInWorktree: { workspace: 'w5', branch: 'fix/12-login', path: '/worktrees/fix-12-login' },
    missions: { queue: [], log: [], newCount: 0 },
    autopilot: {
      settings: { enabled: true, start: '23:00', end: '07:00', budget: 5 },
      open: false,
      planets: [],
    },
    memoryCoreSettings: {
      setting: undefined,
      missionBotAvailable: true,
      author: undefined,
      status: { state: 'none' },
    },
    buddyTokens: { names: [{ name: 'm5-stopwatch', status: 'set' }] },
    toolTokens: { names: [{ name: 'pocket-bridge', status: 'set' }] },
    homeListener: { on: true, port: 4431, fingerprint: 'AB:CD:EF' },
    missionBotTokens: {
      hosts: [
        { host: 'github.com', status: 'not-set' },
        { host: 'localhost', status: 'set' },
      ],
    },
    instanceSettings: {
      settings: [
        {
          key: 'port',
          group: 'access',
          kind: 'port',
          secret: false,
          needsRestart: true,
          envName: 'COMMS_PORT',
          defaultValue: '4410',
        },
        {
          key: 'speechUrl',
          group: 'voice',
          kind: 'http-url',
          secret: false,
          needsRestart: false,
          envName: 'COMMS_SPEECH_URL',
          value: 'http://localhost:3000',
        },
        {
          key: 'brainstormApiKey',
          group: 'brainstorm',
          kind: 'text',
          secret: true,
          needsRestart: false,
          envName: 'COMMS_BRAINSTORM_API_KEY',
          status: 'set',
        },
        {
          key: 'multiplexer',
          group: 'machine',
          kind: 'choice',
          choices: ['herdr', 'hc'],
          secret: false,
          needsRestart: false,
          envName: 'COMMS_MULTIPLEXER',
          defaultValue: 'herdr',
        },
      ],
      restartNeeded: false,
      canRestart: true,
    },
    modelSettings: {
      claude: {
        choices: [
          { id: 'fable', label: 'Fable' },
          { id: 'opus', label: 'Opus' },
          { id: 'sonnet', label: 'Sonnet' },
          { id: 'haiku', label: 'Haiku' },
        ],
        default: undefined,
      },
      pi: {
        choices: [{ id: 'openai/gpt-6-luna', label: 'openai/gpt-6-luna' }],
        default: undefined,
      },
      missions: {
        choices: [
          { id: 'fable', label: 'Fable' },
          { id: 'opus', label: 'Opus' },
          { id: 'sonnet', label: 'Sonnet' },
          { id: 'haiku', label: 'Haiku' },
        ],
        default: undefined,
      },
      brainstorm: {
        choices: [{ id: 'openai/gpt-6-luna', label: 'GPT-6 Luna · openai' }],
        default: undefined,
        setUp: true,
      },
    },
    agentUsage: new Map(),
    usage: { limits: undefined, today: { inputTokens: 0, outputTokens: 0, cost: undefined } },
    memoryCore: true,
    todos: new Map(),
    memoryRows: undefined,
    notes: new Map(),
    changes: [],
    memoryFailure: undefined,
    investigated: {
      workspace: 'w7',
      branch: 'chore/investigate-x',
      path: '/worktrees/chore-investigate-x',
      agent: { ref: 'chore-investigate-x', started: true, prompted: true },
    },
    ...initial,
  };
  const calls = {
    prompts: [] as Array<[string, string]>,
    /** The image ids of each prompt, in the order of `prompts`. */
    promptImages: [] as Array<ReadonlyArray<string>>,
    uploads: [] as Array<Blob>,
    /** How often the app asked whether the server transcribes. */
    speechAsked: 0,
    /** The voice messages sent for transcription. */
    voiceMessages: [] as Array<Blob>,
    keys: [] as Array<[string, ReadonlyArray<Key>]>,
    typed: [] as Array<[string, string]>,
    answers: [] as Array<
      | [string, string, ReadonlyArray<ReadonlyArray<number>>]
      | [string, string, ReadonlyArray<ReadonlyArray<number>>, ReadonlyArray<string>]
    >,
    chats: [] as Array<[string, string]>,
    seen: [] as Array<string>,
    registered: [] as Array<string>,
    /** How often the other repositories were read. */
    otherRepositoryReads: 0,
    /** Every send on a mission, as `<planet> #<number> <lane>`. */
    sentMissions: [] as Array<string>,
    /** Every chosen level, as `<planet> <level>`. */
    chosenLevels: [] as Array<string>,
    /** Every abort, remove and resume, as `<request> <id>`. */
    missionRequests: [] as Array<string>,
    missionsSeen: 0,
    /** Every Autopilot settings change, in order. */
    autopilotSettings: [] as Array<AutopilotSettingsView>,
    unregistered: [] as Array<string>,
    tasks: [] as Array<NewTask>,
    implemented: [] as Array<[string, number, string, (string | undefined)?, string?]>,
    closed: [] as Array<[string, number]>,
    closedAgents: [] as Array<[string, boolean]>,
    brainstormMessages: [] as Array<string>,
    /** The image ids of each brainstorm message, in the order of `brainstormMessages`. */
    brainstormImageIds: [] as Array<ReadonlyArray<string>>,
    decisions: [] as Array<[string, ProposalDecision]>,
    brainstormResets: 0,
    /** Where each follow of the brainstorm started: the `after` it asked for. */
    brainstormFollows: [] as Array<number>,
    pushKeys: 0,
    subscribed: [] as Array<PushSubscriptionView>,
    unsubscribed: [] as Array<string>,
    savedQuickReplies: [] as Array<ReadonlyArray<string>>,
    /** How often each agent's pull requests and each pull request's changes were read. */
    pullRequestReads: [] as Array<string>,
    changesReads: [] as Array<string>,
    /** Each read of an agent's whole conversation, by its ref. */
    conversationReads: [] as Array<string>,
    removedPullRequests: [] as Array<[string, string]>,
    taskStartSends: [] as Array<[string, TaskStartSend]>,
    dismissedTaskStarts: [] as Array<string>,
    startedInWorktree: [] as Array<[string, number, string, AgentToStart, string?]>,
    /** Every Investigate, as `[id, agent, model?]`, and every Mark done by id. */
    investigations: [] as Array<[string, AgentToStart, string?]>,
    todosDone: [] as Array<string>,
    savedModelDefaults: [] as Array<ModelDefaultsView>,
    savedMemoryCoreSettings: [] as Array<MemoryCoreSettingRequestView>,
    changedInstanceSettings: [] as Array<InstanceSettingsChangeView>,
    restarts: 0,
    replacedBotTokens: [] as Array<[string, string]>,
    removedBotTokens: [] as Array<string>,
    madeBuddyTokens: [] as Array<string>,
    revokedBuddyTokens: [] as Array<string>,
    madeToolTokens: [] as Array<string>,
    revokedToolTokens: [] as Array<string>,
    changedModels: [] as Array<[string, string]>,
    usageSince: [] as Array<number>,
  };
  const brainstormFollowers = new Set<(event: BrainstormEventView) => void>();
  const failBrainstorm = () => {
    const failure = state.brainstormFailure;
    state.brainstormFailure = undefined;
    if (failure !== undefined) throw failure;
  };
  const overviewFollowers = new Set<(state: OverviewStateView) => void>();
  const activityFollowers = new Set<(activity: ActivityView) => void>();
  const logbookFollowers = new Set<() => void>();
  const agentFollowers = new Map<string, Set<(event: AgentEventView) => void>>();
  const subagentFollowers = new Map<string, Set<(event: SubagentEventView) => void>>();

  const find = (ref: string) => {
    const agent = state.agents.get(ref);
    if (agent === undefined) throw new RequestError(`No live agent is named ${ref}.`, 404);
    return agent;
  };

  const prKey = ({ owner, name, number }: PullRequestRef) => `${owner}/${name}#${number}`;
  const client: CommsClient = {
    overview: async () => state.overview,
    pullRequests: async (ref) => {
      calls.pullRequestReads.push(ref);
      return [...(state.pullRequests.get(ref) ?? [])];
    },
    pullRequestChanges: async (_ref, pullRequest) => {
      calls.changesReads.push(prKey(pullRequest));
      const changes = state.pullRequestChanges.get(prKey(pullRequest));
      if (changes === undefined) throw new RequestError('Pull request not found', 404);
      if (changes instanceof RequestError) throw changes;
      return changes;
    },
    removePullRequest: async (ref, pullRequest) => {
      calls.removedPullRequests.push([ref, prKey(pullRequest)]);
      state.pullRequests.set(
        ref,
        (state.pullRequests.get(ref) ?? []).filter((entry) => prKey(entry) !== prKey(pullRequest)),
      );
    },
    agent: async (ref) => find(ref),
    conversation: async (ref) => {
      calls.conversationReads.push(ref);
      return state.conversations.get(ref) ?? { entries: [], currentStep: 'Thinking…' };
    },
    subagent: async (ref, id) => {
      const subagent = state.subagents.get(`${ref}/${id}`);
      if (subagent === undefined) throw new RequestError(`${ref} has no subagent ${id}.`, 404);
      return subagent;
    },
    screen: async (ref) => state.screens.get(ref) ?? '',
    prompt: async (ref, text, imageIds = []) => {
      await state.promptGate;
      if (state.promptFailure !== undefined) throw new RequestError(state.promptFailure, 409);
      calls.prompts.push([ref, text]);
      calls.promptImages.push(imageIds);
    },
    uploadImage: async (image) => {
      const failure = state.uploadFailure;
      state.uploadFailure = undefined;
      if (failure !== undefined) throw new RequestError(failure, 422);
      calls.uploads.push(image);
      return `image-${calls.uploads.length}`;
    },
    imageUrl: (id) => `/api/v1/images/${id}`,
    speech: async () => {
      calls.speechAsked += 1;
      return state.speechAvailable;
    },
    transcribe: async (voiceMessage) => {
      calls.voiceMessages.push(voiceMessage);
      await state.transcriptionGate;
      if (state.transcription instanceof RequestError) throw state.transcription;
      return state.transcription;
    },
    type: async (ref, text) => {
      await state.typeGate;
      if (state.typeFailure !== undefined) throw new RequestError(state.typeFailure, 409);
      calls.typed.push([ref, text]);
    },
    keys: async (ref, keys) => {
      calls.keys.push([ref, keys]);
    },
    answer: async (ref, call, answers, texts) => {
      const failure = state.answerFailure;
      state.answerFailure = undefined;
      if (failure !== undefined) throw failure;
      calls.answers.push(texts === undefined ? [ref, call, answers] : [ref, call, answers, texts]);
    },
    chat: async (ref, call) => {
      const failure = state.chatFailure;
      state.chatFailure = undefined;
      if (failure !== undefined) throw failure;
      calls.chats.push([ref, call]);
    },
    seen: async (ref) => {
      calls.seen.push(ref);
    },
    planets: async () => ({ planets: state.planets }),
    otherRepositories: async () => {
      calls.otherRepositoryReads += 1;
      return { repositories: state.others };
    },
    registerPlanet: async (name) => {
      calls.registered.push(name);
      state.others = state.others.filter((other) => other !== name);
      state.planets = [...state.planets, { name, open: false }];
    },
    chooseAutonomy: async (planet, level) => {
      calls.chosenLevels.push(`${planet} ${level}`);
    },
    resumePlanet: async (planet) => {
      calls.missionRequests.push(`resume planet ${planet}`);
    },
    allowApps: async (planet, apps) => {
      calls.missionRequests.push(`allow ${planet} ${apps.join(',')}`);
    },
    sendOnMission: async (planet, number, lane, model) => {
      calls.sentMissions.push(
        `${planet} #${number} ${lane}${model === undefined ? '' : ` ${model}`}`,
      );
      if (state.missionFailure !== undefined) throw state.missionFailure;
      return {
        id: '3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b',
        planet,
        issue: { number, title: 'An issue', url: `http://gitea/${number}` },
        lane,
        state: 'queued',
        sentAt: 1,
      };
    },
    missions: async () => state.missions,
    removeMission: async (id) => {
      calls.missionRequests.push(`remove ${id}`);
    },
    reorderMissions: async (ids) => {
      calls.missionRequests.push(`reorder ${ids.join(',')}`);
      const queue = ids.flatMap((id) => state.missions.queue.filter((each) => each.id === id));
      if (queue.length !== state.missions.queue.length) {
        throw new RequestError('The mission queue changed.', 409);
      }
      state.missions = { ...state.missions, queue };
    },
    changeMissionModel: async (id, model) => {
      calls.missionRequests.push(`model ${id} ${model}`);
      const failure = state.missionModelFailure;
      if (failure !== undefined) {
        state.missionModelFailure = undefined;
        throw failure;
      }
      const queued = state.missions.queue.find((each) => each.id === id);
      if (queued === undefined) throw new RequestError('No such mission.', 404);
      const { model: _old, ...rest } = queued;
      const changed = model === '' ? rest : { ...rest, model };
      state.missions = {
        ...state.missions,
        queue: state.missions.queue.map((each) => (each.id === id ? changed : each)),
      };
      return changed;
    },
    abortMission: async (id) => {
      calls.missionRequests.push(`abort ${id}`);
    },
    resumeMission: async (id) => {
      calls.missionRequests.push(`resume ${id}`);
    },
    deployMission: async (id) => {
      calls.missionRequests.push(`deploy ${id}`);
    },
    missionsSeen: async () => {
      calls.missionsSeen += 1;
    },
    autopilot: async () => state.autopilot,
    updateAutopilot: async (settings) => {
      calls.autopilotSettings.push(settings);
      state.autopilot = { ...state.autopilot, settings };
      return state.autopilot;
    },
    preflight: async (planet) => {
      const preflight = state.preflights.get(planet);
      // A planet without an entry is still being checked, so it shows no result.
      if (preflight === undefined) return new Promise<never>(() => undefined);
      if (preflight instanceof RequestError) throw preflight;
      return preflight;
    },
    unregisterPlanet: async (planet) => {
      calls.unregistered.push(planet);
      state.planets = state.planets.filter((each) => each.name !== planet);
      state.others = [...state.others, planet];
    },
    createTask: async (task) => {
      calls.tasks.push(task);
      if (state.created instanceof RequestError) throw state.created;
      return state.created;
    },
    issues: async (planet) => {
      const list = state.issues.get(planet) ?? { _tag: 'NoForge' };
      if (list instanceof RequestError) throw list;
      return list;
    },
    implementIssue: async (planet, number, branch, additionalInformation, model) => {
      calls.implemented.push(
        model !== undefined
          ? [planet, number, branch, additionalInformation, model]
          : additionalInformation === undefined
            ? [planet, number, branch]
            : [planet, number, branch, additionalInformation],
      );
      if (state.implemented instanceof RequestError) throw state.implemented;
      return state.implemented;
    },
    taskStart: async (ref, fromIssue) => state.taskStarts.get(fromIssue ? `${ref}?issue` : ref),
    sendTaskStart: async (ref, send) => {
      calls.taskStartSends.push([ref, send]);
      if (state.taskStartSent instanceof RequestError) throw state.taskStartSent;
      if (state.taskStartSent.delivery === 'delivered') {
        state.taskStarts.delete(ref);
        state.taskStarts.delete(`${ref}?issue`);
      }
      return state.taskStartSent;
    },
    dismissTaskStart: async (ref) => {
      calls.dismissedTaskStarts.push(ref);
      state.taskStarts.delete(ref);
    },
    memoryTodos: async () => {
      if (state.memoryFailure !== undefined) throw state.memoryFailure;
      const rows =
        state.memoryRows ??
        [...state.todos.values()].map((todo) => ({
          id: todo.id,
          title: todo.title,
          source: todo.source,
          planet: todo.planet,
          status: todo.status,
          created: todo.created,
          resolved: todo.resolved,
          investigation:
            todo.investigation === null
              ? null
              : { branch: todo.investigation.branch, agent: todo.investigation.agent },
          state:
            todo.status === 'open'
              ? ('open' as const)
              : todo.resolved !== null && todo.investigation === null
                ? ('closed-by-itself' as const)
                : ('done' as const),
          firings: todo.otherFirings.length + 1,
        }));
      return { configured: state.memoryCore, rows: state.memoryCore ? rows : [] };
    },
    notes: async () => {
      if (state.memoryFailure !== undefined) throw state.memoryFailure;
      const notes = [...state.notes.values()].map(
        ({ body: _body, links: _links, ...summary }) => summary,
      );
      return { configured: state.memoryCore, notes: state.memoryCore ? notes : [] };
    },
    note: async (id) => {
      if (state.memoryFailure !== undefined) throw state.memoryFailure;
      const note = state.notes.get(id);
      if (note === undefined) throw new RequestError(`The memory core has no note ${id}.`, 404);
      return note;
    },
    memoryChanges: async () => {
      if (state.memoryFailure !== undefined) throw state.memoryFailure;
      return { configured: state.memoryCore, changes: state.memoryCore ? state.changes : [] };
    },
    todo: async (id) => {
      const todo = state.todos.get(id);
      if (todo === undefined) throw new RequestError(`The memory core has no to-do ${id}.`, 404);
      return todo;
    },
    markTodoDone: async (id) => {
      calls.todosDone.push(id);
      const todo = state.todos.get(id);
      if (todo === undefined) throw new RequestError(`The memory core has no to-do ${id}.`, 404);
      const done = { ...todo, status: 'done' as const };
      state.todos.set(id, done);
      return done;
    },
    investigate: async (id, kind, model) => {
      calls.investigations.push(model === undefined ? [id, kind] : [id, kind, model]);
      if (state.investigated instanceof RequestError) throw state.investigated;
      const todo = state.todos.get(id);
      if (todo !== undefined) {
        state.todos.set(id, {
          ...todo,
          investigation: {
            branch: state.investigated.branch,
            agent: state.investigated.agent?.ref ?? '',
            live: true,
          },
        });
      }
      return state.investigated;
    },
    startAgentInWorktree: async (planet, number, branch, kind, model) => {
      calls.startedInWorktree.push(
        model === undefined
          ? [planet, number, branch, kind]
          : [planet, number, branch, kind, model],
      );
      if (state.startedInWorktree instanceof RequestError) throw state.startedInWorktree;
      return state.startedInWorktree;
    },
    closeIssue: async (planet, number) => {
      calls.closed.push([planet, number]);
      if (state.closeFailure !== undefined) throw state.closeFailure;
      const list = state.issues.get(planet);
      if (list !== undefined && !(list instanceof RequestError) && list._tag === 'Listed') {
        state.issues.set(planet, {
          ...list,
          issues: list.issues.filter((issue) => issue.number !== number),
        });
      }
    },
    closeAgent: async (ref, force) => {
      calls.closedAgents.push([ref, force]);
      const failure = state.closeAgentFailures.shift();
      if (failure !== undefined) throw failure;
    },
    brainstorm: async () => state.brainstorm,
    sendBrainstorm: async (text, imageIds = []) => {
      await state.sendGate;
      failBrainstorm();
      calls.brainstormMessages.push(text);
      calls.brainstormImageIds.push(imageIds);
    },
    decideProposal: async (id, decision) => {
      failBrainstorm();
      calls.decisions.push([id, decision]);
    },
    resetBrainstorm: async () => {
      calls.brainstormResets += 1;
    },
    pushKey: async () => {
      calls.pushKeys += 1;
      return 'BServerKey';
    },
    subscribePush: async (subscription) => {
      const failure = state.subscribeFailure;
      state.subscribeFailure = undefined;
      if (failure !== undefined) throw failure;
      calls.subscribed.push(subscription);
    },
    unsubscribePush: async (endpoint) => {
      calls.unsubscribed.push(endpoint);
    },
    instanceSettings: async () => state.instanceSettings,
    changeInstanceSettings: async (change) => {
      calls.changedInstanceSettings.push(change);
      const failure = state.changeInstanceSettingsFailure;
      state.changeInstanceSettingsFailure = undefined;
      if (failure !== undefined) throw failure;
      let restartNeeded = state.instanceSettings.restartNeeded;
      const settings = state.instanceSettings.settings.map((setting) => {
        const value = (setting.secret ? change.secrets : change.values)?.[setting.key];
        if (value === undefined) return setting;
        if (setting.needsRestart) restartNeeded = true;
        if (setting.secret)
          return { ...setting, status: value === null ? 'not-set' : 'set' } as const;
        const { value: _old, ...rest } = setting;
        return value === null ? rest : { ...rest, value };
      });
      state.instanceSettings = { ...state.instanceSettings, settings, restartNeeded };
      return state.instanceSettings;
    },
    restartServer: async () => {
      calls.restarts += 1;
    },
    missionBotTokens: async () => state.missionBotTokens,
    replaceMissionBotToken: async (host, token) => {
      calls.replacedBotTokens.push([host, token]);
      const others = state.missionBotTokens.hosts.filter((entry) => entry.host !== host);
      state.missionBotTokens = {
        hosts: [...others, { host, status: 'set' as const }].sort((a, b) =>
          a.host.localeCompare(b.host),
        ),
      };
      return state.missionBotTokens;
    },
    removeMissionBotToken: async (host) => {
      calls.removedBotTokens.push(host);
      state.missionBotTokens = {
        hosts: state.missionBotTokens.hosts.map((entry) =>
          entry.host === host ? { host, status: 'not-set' as const } : entry,
        ),
      };
      return state.missionBotTokens;
    },
    homeListener: async () => state.homeListener,
    buddyTokens: async () => state.buddyTokens,
    makeBuddyToken: async (name) => {
      calls.madeBuddyTokens.push(name);
      state.buddyTokens = {
        names: [...state.buddyTokens.names, { name, status: 'set' as const }].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      };
      return { name, token: 'new-buddy-secret' };
    },
    revokeBuddyToken: async (name) => {
      calls.revokedBuddyTokens.push(name);
      state.buddyTokens = {
        names: state.buddyTokens.names.filter((entry) => entry.name !== name),
      };
      return state.buddyTokens;
    },
    toolTokens: async () => state.toolTokens,
    makeToolToken: async (name) => {
      calls.madeToolTokens.push(name);
      state.toolTokens = {
        names: [...state.toolTokens.names, { name, status: 'set' as const }].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      };
      return { name, token: 'new-tool-secret' };
    },
    revokeToolToken: async (name) => {
      calls.revokedToolTokens.push(name);
      state.toolTokens = {
        names: state.toolTokens.names.filter((entry) => entry.name !== name),
      };
      return state.toolTokens;
    },
    memoryCoreSettings: async () => state.memoryCoreSettings,
    saveMemoryCoreSettings: async (setting) => {
      calls.savedMemoryCoreSettings.push(setting);
      const failure = state.saveMemoryCoreSettingsFailure;
      state.saveMemoryCoreSettingsFailure = undefined;
      if (failure !== undefined) throw failure;
      if (setting.access === 'local') {
        state.memoryCoreSettings = {
          ...state.memoryCoreSettings,
          setting: { access: 'local' },
          author: { name: 'Pocket Comms', email: 'pocket-comms@localhost' },
          status: { state: 'local', at: '2026-12-08T10:00:00.000Z' },
        };
        return state.memoryCoreSettings;
      }
      const saved = state.memoryCoreSettings.setting;
      const access = setting.access === 'mission-bot' ? 'mission-bot' : 'token';
      const host = setting.host === 'gitea' || setting.host === 'gitlab' ? setting.host : 'github';
      state.memoryCoreSettings = {
        ...state.memoryCoreSettings,
        setting: {
          host,
          url: setting.url ?? '',
          access,
          tokenSet:
            access === 'token' &&
            (setting.token !== undefined ||
              (saved !== undefined && saved !== null && 'tokenSet' in saved && saved.tokenSet)),
        },
        author: { name: 'smotastic', email: '1+smotastic@users.noreply.github.com' },
        status: { state: 'connected', user: 'smotastic', at: '2026-12-07T10:00:00.000Z' },
      };
      return state.memoryCoreSettings;
    },
    modelSettings: async () => state.modelSettings,
    saveModelDefaults: async (defaults) => {
      calls.savedModelDefaults.push(defaults);
      const failure = state.saveModelDefaultsFailure;
      state.saveModelDefaultsFailure = undefined;
      if (failure !== undefined) throw failure;
      const chosen = (value: string | undefined) => (value === '' ? undefined : value);
      state.modelSettings = {
        claude: { ...state.modelSettings.claude, default: chosen(defaults.claude) },
        pi: { ...state.modelSettings.pi, default: chosen(defaults.pi) },
        missions: { ...state.modelSettings.missions, default: chosen(defaults.missions) },
        brainstorm: { ...state.modelSettings.brainstorm, default: chosen(defaults.brainstorm) },
      };
      return state.modelSettings;
    },
    changeModel: async (ref, model) => {
      calls.changedModels.push([ref, model]);
      const failure = state.changeModelFailure;
      state.changeModelFailure = undefined;
      if (failure !== undefined) throw failure;
    },
    agentUsage: async (ref) => {
      const usage = state.agentUsage.get(ref);
      if (usage === undefined) throw new RequestError('The agent has no conversation to show', 404);
      return usage;
    },
    usage: async (since) => {
      calls.usageSince.push(since);
      return state.usage;
    },
    quickReplies: async () => state.quickReplies,
    saveQuickReplies: async (replies) => {
      calls.savedQuickReplies.push(replies);
      const failure = state.saveQuickRepliesFailure;
      state.saveQuickRepliesFailure = undefined;
      if (failure !== undefined) throw failure;
      state.quickReplies = replies;
      return replies;
    },
    followBrainstorm: (after, onEvent, onLive) => {
      const from = after();
      calls.brainstormFollows.push(from);
      state.brainstormLog.filter((event) => event.sequence > from).forEach(onEvent);
      brainstormFollowers.add(onEvent);
      onLive(true);
      return () => brainstormFollowers.delete(onEvent);
    },
    activity: async () => state.activity,
    logbook: async (query) => {
      state.logbookReads.push({
        ...(query.planet === undefined ? {} : { planet: query.planet }),
        ...(query.kind === undefined ? {} : { kind: query.kind }),
        ...(query.before === undefined ? {} : { before: query.before }),
      });
      if (!state.logbookSetUp) return { setUp: false, entries: [] };
      const matching = state.logbook.filter(
        (entry) =>
          (query.planet === undefined || entry.planet === query.planet) &&
          (query.kind === undefined || entry.kind === query.kind) &&
          (query.before === undefined || entry.seq < query.before),
      );
      const entries = matching.slice(0, LOGBOOK_PAGE);
      const last = entries.at(-1);
      return matching.length > LOGBOOK_PAGE && last !== undefined
        ? { setUp: true, entries, next: last.seq }
        : { setUp: true, entries };
    },
    followLogbook: (onChange, onLive) => {
      logbookFollowers.add(onChange);
      onChange();
      onLive(true);
      return () => logbookFollowers.delete(onChange);
    },
    followActivity: (onActivity, onLive) => {
      activityFollowers.add(onActivity);
      onLive(true);
      return () => activityFollowers.delete(onActivity);
    },
    followOverview: (onState, onLive) => {
      overviewFollowers.add(onState);
      onLive(true);
      return () => overviewFollowers.delete(onState);
    },
    followAgent: (ref, onEvent, onLive) => {
      const followers = agentFollowers.get(ref) ?? new Set();
      followers.add(onEvent);
      agentFollowers.set(ref, followers);
      onLive(true);
      return () => followers.delete(onEvent);
    },
    followSubagent: (ref, id, onEvent, onLive) => {
      const key = `${ref}/${id}`;
      const followers = subagentFollowers.get(key) ?? new Set();
      followers.add(onEvent);
      subagentFollowers.set(key, followers);
      onLive(true);
      return () => followers.delete(onEvent);
    },
  };

  return {
    client,
    state,
    calls,
    emitOverview: (next: OverviewStateView) => overviewFollowers.forEach((follow) => follow(next)),
    emitAgent: (ref: string, event: AgentEventView) =>
      agentFollowers.get(ref)?.forEach((follow) => follow(event)),
    emitSubagent: (ref: string, id: string, event: SubagentEventView) =>
      subagentFollowers.get(`${ref}/${id}`)?.forEach((follow) => follow(event)),
    /** Hands an event to the sheets that follow; an entry is also kept in the log. */
    emitBrainstorm: (event: BrainstormEventView) => {
      if (event.kind === 'entry') state.brainstormLog.push(event);
      brainstormFollowers.forEach((follow) => follow(event));
    },
    emitActivity: (next: ActivityView) => activityFollowers.forEach((follow) => follow(next)),
    emitLogbook: () => logbookFollowers.forEach((follow) => follow()),
  };
};

/**
 * Image handling without a canvas: an image is sent as it was picked, a file named `broken.*`
 * cannot be read, one named `slow.*` takes a moment, and a thumbnail is named after the file.
 */
export const fakeImageHandling: ImageHandling = {
  prepare: async (file) => {
    if (file.name.startsWith('slow.')) await new Promise((resolve) => setTimeout(resolve, 50));
    if (file.name.startsWith('broken.')) {
      throw new UnreadableImageError(`${file.name} cannot be read as an image.`);
    }
    return file;
  },
  preview: (blob) => `blob:${blob instanceof File ? blob.name : 'image'}`,
  release: () => undefined,
};

/**
 * A device's push support as the browser would report it. `subscribe` resolves to the
 * subscription unless the owner denies, which `answer` decides.
 */
export const fakeDevicePush = (initial: DevicePushState) => {
  const device = {
    state: initial,
    answer: 'granted' as NotificationPermission,
    /** The server keys each subscribe got. */
    keys: [] as Array<string>,
  };
  const subscription: PushSubscriptionView = {
    endpoint: 'https://push.example/this-device',
    keys: { p256dh: 'p256dh', auth: 'auth' },
  };
  const push: DevicePush = {
    state: async () => device.state,
    subscribe: async (serverKey) => {
      if (device.answer !== 'granted') {
        device.state = { _tag: 'Denied' };
        return undefined;
      }
      device.keys.push(await serverKey());
      device.state = { _tag: 'Ready', subscribed: true };
      return subscription;
    },
    unsubscribe: async () => {
      device.state = { _tag: 'Ready', subscribed: false };
      return subscription.endpoint;
    },
  };
  return { device, push };
};

/**
 * Renders the whole app at `path` with `client`, through the router and a fresh query cache that
 * does not retry, so a failed request shows at once.
 */
export const renderApp = ({
  client,
  path = '/',
  devicePush = fakeDevicePush({ _tag: 'Unsupported' }).push,
  microphone = fakeMicrophone().microphone,
  updates = idleUpdateController,
}: {
  readonly client: CommsClient;
  readonly path?: string;
  readonly devicePush?: DevicePush;
  readonly microphone?: Microphone;
  /** The update controller, such as `fakeUpdateController()`'s, to see the reload holds. */
  readonly updates?: UpdateController;
}) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createAppRouter({
    client,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ImageHandlingContext.Provider value={fakeImageHandling}>
        <DevicePushContext.Provider value={devicePush}>
          <MicrophoneProvider microphone={microphone}>
            <UpdateContext.Provider value={updates}>
              <RouterProvider router={router} />
            </UpdateContext.Provider>
          </MicrophoneProvider>
        </DevicePushContext.Provider>
      </ImageHandlingContext.Provider>
    </QueryClientProvider>,
  );
  return { router, queryClient };
};

/**
 * Ends a test (`src/test-setup.ts` runs it after each): unmounts what it rendered, then waits one
 * timer turn. TanStack Query delivers its batched notifications on a zero-delay timer; one still
 * to come after the last test would reach React once the test file's page is gone, and fail the
 * run with "window is not defined" though every test passed.
 */
export const endTest = async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
};
