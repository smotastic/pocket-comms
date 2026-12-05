import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import type { ActivityEvent, ActivitySubject, NewActivity } from './activity.js';
import { AgentKey } from './input.js';
import type { AutopilotFile, AutopilotNight, PlanetTriage } from './autopilot.js';
import type { Mission, MissionsFile, MissionState } from './mission.js';
import type { PlanetRegistry, Preflight, PreflightResult } from './planet.js';
import type { TaskStart } from './task-start.js';

// The rules of the logbook (ADR 0024): its kinds and entries, and what to record when a saved
// file changes. The logbook only observes: each rule compares a file before and after one save,
// so a state that comes and goes between two saves is not recorded.

/** What an entry is about; the owner filters the logbook by it. */
export type LogbookKind = 'planets' | 'preflight' | 'missions' | 'autopilot' | 'agents';

export const LOGBOOK_KINDS: ReadonlyArray<LogbookKind> = [
  'planets',
  'preflight',
  'missions',
  'autopilot',
  'agents',
];

/** How many entries one page of the logbook holds. */
export const LOGBOOK_PAGE = 50;

/** How often the background check computes every planet's preflight, in milliseconds. */
export const PREFLIGHT_WATCH_MS = 5 * 60 * 1000;

/** An entry before it gets its id, time and place in the logbook. */
export interface NewLogbookEntry {
  readonly kind: LogbookKind;
  /** What happened within the kind, such as `state` or `no-go`. */
  readonly type: string;
  /** The planet it is about, when it is about one. */
  readonly planet: string | undefined;
  /** One line for the owner. */
  readonly text: string;
  /** What the line says, as data; plain JSON values only. */
  readonly details: Readonly<Record<string, unknown>>;
}

/** One entry of the logbook; `seq` orders the entries, `at` is in epoch milliseconds. */
export interface LogbookEntry extends NewLogbookEntry {
  readonly id: string;
  readonly seq: number;
  readonly at: number;
}

const entry = (
  kind: LogbookKind,
  type: string,
  planet: string | undefined,
  text: string,
  details: Readonly<Record<string, unknown>>,
): NewLogbookEntry => ({ kind, type, planet, text, details });

// ---- Planets ------------------------------------------------------------------------------------

/** Planets registered, unregistered and whose autonomy level changed between two saves. */
export const planetEntries = (
  before: PlanetRegistry | undefined,
  after: PlanetRegistry,
): ReadonlyArray<NewLogbookEntry> => {
  const earlier = new Map((before?.planets ?? []).map((planet) => [planet.name, planet]));
  const later = new Set(after.planets.map((planet) => planet.name));
  const gone = [...earlier.keys()]
    .filter((name) => !later.has(name))
    .map((name) => entry('planets', 'unregistered', name, `${name} was unregistered.`, {}));
  const changed = after.planets.flatMap((planet): ReadonlyArray<NewLogbookEntry> => {
    const previous = earlier.get(planet.name);
    if (previous === undefined) {
      return [
        entry('planets', 'registered', planet.name, `${planet.name} was registered.`, {
          autonomy: planet.autonomy,
        }),
      ];
    }
    if (previous.autonomy === planet.autonomy) return [];
    return [
      entry(
        'planets',
        'autonomy',
        planet.name,
        `${planet.name}'s autonomy level changed from ${previous.autonomy} to ${planet.autonomy}.`,
        { from: previous.autonomy, to: planet.autonomy },
      ),
    ];
  });
  return [...gone, ...changed];
};

// ---- Preflight ----------------------------------------------------------------------------------

/**
 * The entry for a planet's preflight when its result differs from the last one the logbook holds;
 * a planet without one gets its first result.
 */
export const preflightEntry = (
  planet: string,
  preflight: Pick<Preflight, 'result' | 'checks'>,
  last: PreflightResult | undefined,
): NewLogbookEntry | undefined => {
  if (preflight.result === last) return undefined;
  const failing = preflight.checks
    .filter((check) => !check.passed)
    .map((check) => ({ check: check.check, reason: check.reason }));
  const text =
    preflight.result === 'go'
      ? `${planet}'s preflight turned go.`
      : `${planet}'s preflight turned no-go: ${failing.map((check) => `${check.check}: ${check.reason}`).join(' ')}`;
  return entry('preflight', preflight.result, planet, text, { failing });
};

// ---- Missions -----------------------------------------------------------------------------------

const STATE_WORDS: Record<MissionState, string> = {
  queued: 'queued',
  working: 'working',
  waiting: 'waiting on the owner',
  'pull-request': 'pull request',
  lost: 'lost',
  releasing: 'releasing',
  deploying: 'deploying',
  merged: 'merged',
  failed: 'failed',
  aborted: 'aborted',
  held: 'held',
  deployed: 'deployed',
  'rolled-back': 'rolled back',
  'not-deployed': 'merged, not deployed',
  'nothing-to-release': 'merged, nothing to release',
  'awaiting-deploy': 'waiting for the Deploy',
  'deploy-lost': 'deploy lost',
  down: 'down',
  released: 'merged, released elsewhere',
};

/** The states of a failed deploy, each of which pauses its planet. */
const PAUSING: ReadonlySet<MissionState> = new Set(['rolled-back', 'down', 'deploy-lost']);

const missionName = (mission: Mission) => `#${mission.issue.number} ${mission.issue.title}`;

const missionDetails = (mission: Mission) => ({
  mission: mission.id,
  issue: mission.issue.number,
  url: mission.issue.url,
  lane: mission.lane,
});

const stateEntry = (mission: Mission, from: MissionState | undefined): NewLogbookEntry => {
  const to = STATE_WORDS[mission.state];
  const reason = mission.reason === undefined ? '' : ` ${mission.reason}`;
  const text =
    from === undefined
      ? `Mission ${missionName(mission)} (${mission.lane}) is ${to}.${reason}`
      : `Mission ${missionName(mission)}: ${STATE_WORDS[from]} → ${to}.${reason}`;
  return entry('missions', 'state', mission.planet, text, {
    ...missionDetails(mission),
    from: from ?? null,
    to: mission.state,
    reason: mission.reason ?? null,
    autopilot: mission.autopilot === true,
  });
};

/** The deploy a mission started, once its release at `step` has a deploy script run. */
const deployStarted = (before: Mission | undefined, after: Mission): boolean => {
  const job = after.deploy?.job;
  return job !== undefined && job !== before?.deploy?.job;
};

const missionChanges = (
  before: Mission | undefined,
  after: Mission,
): ReadonlyArray<NewLogbookEntry> => {
  const changes: Array<NewLogbookEntry> = [];
  if (before?.state !== after.state) changes.push(stateEntry(after, before?.state));
  if (deployStarted(before, after) && after.deploy !== undefined) {
    const release = after.deploy.releases[after.deploy.step];
    const tag = release?.tag ?? 'a release';
    changes.push(
      entry('missions', 'deploy', after.planet, `Deploying ${tag} of ${missionName(after)}.`, {
        ...missionDetails(after),
        tag,
        app: release?.app ?? null,
      }),
    );
  }
  if (before?.releases === undefined && after.releases !== undefined) {
    for (const release of after.releases) {
      changes.push(
        entry(
          'missions',
          'release',
          after.planet,
          `${release.tag} of ${missionName(after)}: ${release.outcome.replace('-', ' ')}.`,
          { ...missionDetails(after), tag: release.tag, outcome: release.outcome },
        ),
      );
    }
  }
  if (PAUSING.has(after.state) && before?.state !== after.state) {
    changes.push(
      entry(
        'missions',
        'paused',
        after.planet,
        `${after.planet} is paused: the deploy of ${missionName(after)} is ${STATE_WORDS[after.state]}.`,
        { ...missionDetails(after), state: after.state, fixIssue: after.fixIssue ?? null },
      ),
    );
  }
  if (before?.resumedAt === undefined && after.resumedAt !== undefined) {
    changes.push(
      entry(
        'missions',
        'resumed',
        after.planet,
        `The owner resumed ${after.planet} after ${missionName(after)}.`,
        missionDetails(after),
      ),
    );
  }
  return changes;
};

/** New missions, state changes, deploys, releases, pauses and resumes between two saves. */
export const missionEntries = (
  before: MissionsFile,
  after: MissionsFile,
): ReadonlyArray<NewLogbookEntry> => {
  const earlier = new Map(before.missions.map((mission) => [mission.id, mission]));
  return after.missions.flatMap((mission) => {
    const previous = earlier.get(mission.id);
    return previous === mission ? [] : missionChanges(previous, mission);
  });
};

// ---- Autopilot ----------------------------------------------------------------------------------

const VERDICT_WORDS = { hop: 'hop', 'full-flight': 'full flight', 'not-ready': 'not ready' };

const triageChanges = (
  window: string,
  before: PlanetTriage | undefined,
  after: PlanetTriage,
): ReadonlyArray<NewLogbookEntry> => {
  const seen = new Set((before?.verdicts ?? []).map((verdict) => verdict.number));
  const verdicts = after.verdicts
    .filter((verdict) => !seen.has(verdict.number))
    .map((verdict) =>
      entry(
        'autopilot',
        'verdict',
        after.planet,
        `Triage of #${verdict.number} ${verdict.title}: ${VERDICT_WORDS[verdict.verdict]} — ${verdict.reason}`,
        {
          window,
          issue: verdict.number,
          url: verdict.url,
          verdict: verdict.verdict,
          reason: verdict.reason,
        },
      ),
    );
  const skipped =
    after.skipped !== undefined && before?.skipped === undefined
      ? [
          entry(
            'autopilot',
            'triage-skipped',
            after.planet,
            `Triage of ${after.planet} skipped: ${after.skipped}`,
            { window, reason: after.skipped },
          ),
        ]
      : [];
  return [...verdicts, ...skipped];
};

const nightChanges = (
  before: AutopilotNight | undefined,
  after: AutopilotNight,
  budget: number,
): ReadonlyArray<NewLogbookEntry> => {
  const window = after.window;
  const earlier = before?.window === window ? before : undefined;
  const changes: Array<NewLogbookEntry> = [];
  if (earlier === undefined) {
    changes.push(
      entry(
        'autopilot',
        'window-opened',
        undefined,
        `Autopilot window ${window} opened, with a budget of ${budget}.`,
        { window, budget },
      ),
    );
  }
  const triaged = new Map((earlier?.triage ?? []).map((triage) => [triage.planet, triage]));
  for (const triage of after.triage) {
    changes.push(...triageChanges(window, triaged.get(triage.planet), triage));
  }
  const sentBefore = earlier?.sent.length ?? 0;
  after.sent.slice(sentBefore).forEach((mission, index) => {
    const used = sentBefore + index + 1;
    changes.push(
      entry(
        'autopilot',
        'sent',
        undefined,
        `Autopilot sent a mission: ${used} of its budget of ${budget} used, ${Math.max(budget - used, 0)} left.`,
        { window, mission, used, budget },
      ),
    );
  });
  if (after.stopped !== undefined && earlier?.stopped === undefined) {
    changes.push(
      entry('autopilot', 'stopped', undefined, `Autopilot stopped sending: ${after.stopped}`, {
        window,
        reason: after.stopped,
      }),
    );
  }
  if (after.summarySent && earlier?.summarySent !== true) {
    changes.push(
      entry(
        'autopilot',
        'window-closed',
        undefined,
        `Autopilot window ${window} closed: ${after.sent.length} missions sent.`,
        { window, sent: after.sent.length },
      ),
    );
  }
  return changes;
};

/** A window opened, triage verdicts, missions sent, a stop and a closed window between two saves. */
export const autopilotEntries = (
  before: AutopilotFile,
  after: AutopilotFile,
): ReadonlyArray<NewLogbookEntry> =>
  after.night === undefined || after.night === before.night
    ? []
    : nightChanges(before.night, after.night, after.settings.budget);

// ---- Agents -------------------------------------------------------------------------------------

const activityText = (change: NewActivity): string => {
  const who = change.agent.name ?? change.agent.workspace;
  switch (change.type) {
    case 'appeared':
      return `${who} appeared.`;
    case 'gone':
      return `${who} is gone.`;
    case 'status':
      return change.status === 'blocked'
        ? `${who} needs the owner.`
        : `${who} is ${change.status}.`;
    case 'prompt': {
      const images = change.images === 0 ? '' : ` (${change.images} images)`;
      return `The owner prompted ${who}: ${change.excerpt}${images}`;
    }
    case 'keys':
      return `The owner sent ${who} the keys ${change.keys.join(' ')}.`;
    case 'typed':
      return `The owner typed to ${who}: ${change.excerpt}`;
    case 'answered':
      return `The owner answered ${who}: ${change.excerpt}`;
    case 'chatted':
      return `The owner chose to chat with ${who} about its questions.`;
  }
};

/** An agent's change as an agents entry; its details are the change itself. */
export const activityEntry = (change: NewActivity): NewLogbookEntry =>
  entry('agents', change.type, change.agent.planet, activityText(change), change);

/** The start of a task's agent, once the launch is over. */
export const taskStartEntry = (start: Omit<TaskStart, 'at' | 'prompt'>): NewLogbookEntry => {
  const issue = start.issue === undefined ? '' : ` for #${start.issue}`;
  const agent = start.agent ?? 'an agent';
  return entry(
    'agents',
    'task-started',
    start.planet,
    `Task ${start.branch}${issue} started with ${agent} (${start.kind}): ${start.delivery.replace('-', ' ')}.`,
    {
      branch: start.branch,
      issue: start.issue ?? null,
      agent: start.agent ?? null,
      kind: start.kind,
      delivery: start.delivery,
      reason: start.reason ?? null,
    },
  );
};

// An agents entry's details as saved: JSON leaves out a field that is `undefined`.
const Subject = Schema.Struct({
  paneId: Schema.String,
  ref: Schema.String,
  name: Schema.optional(Schema.String),
  workspace: Schema.String,
  planet: Schema.optional(Schema.String),
  worktree: Schema.optional(Schema.String),
});

const ActivityDetails = Schema.Union([
  Schema.Struct({ type: Schema.tag('appeared'), agent: Subject }),
  Schema.Struct({ type: Schema.tag('gone'), agent: Subject }),
  Schema.Struct({
    type: Schema.tag('status'),
    agent: Subject,
    status: Schema.Literals(['working', 'blocked', 'done']),
  }),
  Schema.Struct({
    type: Schema.tag('prompt'),
    agent: Subject,
    excerpt: Schema.String,
    images: Schema.Int,
  }),
  Schema.Struct({ type: Schema.tag('keys'), agent: Subject, keys: Schema.Array(AgentKey) }),
  Schema.Struct({ type: Schema.tag('typed'), agent: Subject, excerpt: Schema.String }),
  Schema.Struct({ type: Schema.tag('answered'), agent: Subject, excerpt: Schema.String }),
  Schema.Struct({ type: Schema.tag('chatted'), agent: Subject }),
]);

const decodeActivity = Schema.decodeUnknownOption(ActivityDetails);

/**
 * The Activity event an agents entry holds; none for any other entry, such as a task start, or for
 * details that do not read.
 */
export const activityOfEntry = (
  entry: Pick<LogbookEntry, 'id' | 'at' | 'kind' | 'details'>,
): ActivityEvent | undefined => {
  if (entry.kind !== 'agents') return undefined;
  const decoded = decodeActivity(entry.details);
  if (Option.isNone(decoded)) return undefined;
  const { agent, ...change } = decoded.value;
  const subject: ActivitySubject = {
    paneId: agent.paneId,
    ref: agent.ref,
    name: agent.name,
    workspace: agent.workspace,
    planet: agent.planet,
    worktree: agent.worktree,
  };
  return { ...change, agent: subject, id: entry.id, at: entry.at };
};
