import type { ForgeRepository } from './forge.js';
import type { RepositoryName, Issue } from './issue.js';
import type { Release } from './profile.js';
import { compareVersions, type PlannedRelease, touches, versionOfTag } from './release.js';

// The rules of missions (spec 035, ADR 0019): the lanes and their labels, the mission record and
// its file, what may be sent, the mission queue's next mission, the state a running mission is
// in from facts, the mission log, and the first prompts. Nothing here reads the facts.

/** The path a mission takes. */
export type Lane = 'hop' | 'full-flight';

export const LANES: ReadonlyArray<Lane> = ['hop', 'full-flight'];

/** The label that names a lane on an issue. */
export const laneLabel = (lane: Lane): string => `mission:${lane}`;

/** The lane an issue's labels name; none when they name none, or both. */
export const laneOfLabels = (labels: ReadonlyArray<string>): Lane | undefined => {
  const named = LANES.filter((lane) => labels.includes(laneLabel(lane)));
  return named.length === 1 ? named[0] : undefined;
};

/** The colour Gitea gives a lane label the server creates. */
export const LANE_LABEL_STYLE = {
  color: '#5319e7',
  description: 'Mission Control: the lane a mission takes (spec 035).',
} as const;

/** The states of a mission that is not finished. */
export type OpenState =
  | 'queued'
  | 'working'
  | 'waiting'
  | 'pull-request'
  | 'lost'
  | 'releasing'
  | 'deploying';
/** The states of a finished mission. */
export type FinishedState =
  | 'merged'
  | 'failed'
  | 'aborted'
  | 'held'
  | 'deployed'
  | 'rolled-back'
  | 'not-deployed'
  | 'nothing-to-release'
  | 'awaiting-deploy'
  | 'deploy-lost'
  | 'down'
  | 'released';
export type MissionState = OpenState | FinishedState;

/** The states in which a mission is running: at most one mission is in one of them. */
export const RUNNING_STATES: ReadonlySet<MissionState> = new Set([
  'working',
  'waiting',
  'pull-request',
  'lost',
  'releasing',
  'deploying',
]);

const FINISHED_STATES: ReadonlySet<MissionState> = new Set([
  'merged',
  'failed',
  'aborted',
  'held',
  'deployed',
  'rolled-back',
  'not-deployed',
  'nothing-to-release',
  'awaiting-deploy',
  'deploy-lost',
  'down',
  'released',
]);

export const isRunning = (mission: Mission): boolean => RUNNING_STATES.has(mission.state);
export const isFinished = (mission: Mission): boolean => FINISHED_STATES.has(mission.state);

/** A pull request a mission's agent attached, on its planet's repository. */
export interface MissionPullRequest {
  readonly number: number;
  readonly url: string;
}

/** A mission's worktree, and the workspace the multiplexer opened for it. */
export interface MissionWorktree {
  readonly path: string;
  readonly branch: string;
  readonly workspaceId: string;
}

/** One mission as the missions file keeps it. Times are epoch milliseconds. */
/** Where a mission's release and deploy are (spec 036). */
export interface MissionDeploy {
  /** The releases it ships, in order. */
  readonly releases: ReadonlyArray<PlannedRelease>;
  /** The release worked on now, an index into `releases`. */
  readonly step: number;
  /**
   * Waiting for master's CI on `target` (spec 037), pushing the tags, waiting for their release
   * runs, or deploying the release at `step`.
   */
  readonly phase: 'ci' | 'tag' | 'build' | 'deploy';
  /**
   * When the current phase began, to give up on a run or a result that never comes. While the
   * release runs are awaited it moves on by every outage of Gitea, so an outage does not count
   * toward giving up (issue 142).
   */
  readonly since: number;
  /** Since when Gitea has not answered about the release runs, while it does not. */
  readonly unansweredSince?: number | undefined;
  /** The id of the deploy script's run of the release at `step`, once it was started. */
  readonly job?: string | undefined;
  /** The process id of that run, to tell a run that goes on from one that ended (spec 037). */
  readonly pid?: number | undefined;
  /** Whether the owner's Deploy started it, so it waits for the owner again when it cannot go on. */
  readonly byOwner?: boolean | undefined;
  /** The commit the tags go on: the default branch's head when the release was planned. */
  readonly target: string;
}

/**
 * How one release of a mission ended (issue 144): deployed, released (it has no app to deploy),
 * not started because an earlier one failed, or the mission's failure.
 */
export type ReleaseOutcome =
  | 'deployed'
  | 'released'
  | 'not-started'
  | 'rolled-back'
  | 'down'
  | 'deploy-lost'
  | 'failed';

export interface ReleaseResult {
  readonly tag: string;
  readonly outcome: ReleaseOutcome;
}

/**
 * The outcome of each release of `deploy` when the mission ends as `state`, with `failing` the
 * tag whose release or deploy failed (issue 144). Releases deploy one after the other: the
 * deploys before the failing one stay, none after it starts. Before the deploys nothing deployed.
 */
export const releaseOutcomes = (
  deploy: MissionDeploy,
  state: 'deployed' | 'rolled-back' | 'down' | 'deploy-lost' | 'failed',
  failing: string | undefined,
): ReadonlyArray<ReleaseResult> =>
  deploy.releases.map((release, index): ReleaseResult => {
    const done = release.app === undefined ? 'released' : 'deployed';
    if (state === 'deployed') return { tag: release.tag, outcome: done };
    if (release.tag === failing) return { tag: release.tag, outcome: state };
    if (deploy.phase !== 'deploy') return { tag: release.tag, outcome: 'not-started' };
    // Every release run succeeded before the deploys began.
    if (release.app === undefined) return { tag: release.tag, outcome: 'released' };
    return { tag: release.tag, outcome: index < deploy.step ? 'deployed' : 'not-started' };
  });

/** The tags a finished mission made live: deployed, or released without a deploy (issue 144). */
export const liveTags = (mission: Mission): ReadonlyArray<string> =>
  mission.releases === undefined
    ? mission.state === 'deployed'
      ? (mission.versions ?? [])
      : []
    : mission.releases.flatMap((release) =>
        release.outcome === 'deployed' || release.outcome === 'released' ? [release.tag] : [],
      );

/** The tags a finished mission released but did not make live (issue 144). */
export const notLiveTags = (mission: Mission): ReadonlyArray<string> => {
  const live = new Set(liveTags(mission));
  return (mission.versions ?? []).filter((tag) => !live.has(tag));
};

export interface Mission {
  readonly id: string;
  readonly planet: string;
  /** Its planet's repository; one kept before spec 067 has an empty `host`. */
  readonly repository: ForgeRepository;
  readonly issue: { readonly number: number; readonly title: string; readonly url: string };
  readonly lane: Lane;
  readonly state: MissionState;
  readonly sentAt: number;
  /** Its place in the mission queue once the owner reordered it, on the scale of `sentAt`. */
  readonly turn?: number | undefined;
  readonly startedAt?: number | undefined;
  readonly finishedAt?: number | undefined;
  readonly worktree?: MissionWorktree | undefined;
  /** The name of its agent in the multiplexer. */
  readonly agent?: string | undefined;
  /** The id of its agent's conversation, once the agent has one. */
  readonly session?: string | undefined;
  readonly pullRequest?: MissionPullRequest | undefined;
  /** What the agent reported at the end, one paragraph. */
  readonly outcome?: string | undefined;
  /** Why it is held, failed, aborted or lost. */
  readonly reason?: string | undefined;
  /** Its release and deploy while it is releasing or deploying, or queued by the owner's Deploy. */
  readonly deploy?: MissionDeploy | undefined;
  /** The tags it released, once deployed or rolled back. */
  readonly versions?: ReadonlyArray<string> | undefined;
  /** How each of those releases ended (issue 144); none on a mission saved before. */
  readonly releases?: ReadonlyArray<ReleaseResult> | undefined;
  /** The deploy script's output of a rolled-back deploy. */
  readonly output?: string | undefined;
  /** The "fix the failed deploy" issue a rolled-back deploy opened. */
  readonly fixIssue?: number | undefined;
  /** The failed master CI run it waits for the owner's Deploy after (spec 040). */
  readonly ciRun?: string | undefined;
  /** The mission whose owner's Deploy this waiting mission ships with. */
  readonly deployWith?: string | undefined;
  /** When the owner resumed the planet this failed deploy paused (spec 037). */
  readonly resumedAt?: number | undefined;
  /** Whether Autopilot sent it (spec 038). */
  readonly autopilot?: boolean | undefined;
  /** When Claude's reached usage limit resets, while it waits on it (spec 038). */
  readonly limitedUntil?: number | undefined;
  /**
   * The model its agent starts on (spec 072): the owner's choice, or once it started the model it
   * started on. None while queued means the missions default when its turn comes.
   */
  readonly model?: string | undefined;
}

/** The missions file: every mission, and when the owner last opened the mission log. */
export interface MissionsFile {
  readonly missions: ReadonlyArray<Mission>;
  readonly seenAt: number;
}

export const EMPTY_MISSIONS: MissionsFile = { missions: [], seenAt: 0 };

/** How long a finished mission stays in the mission log. */
export const MISSION_LOG_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The file without finished missions older than the log keeps. */
export const pruneMissions = (file: MissionsFile, now: number): MissionsFile => ({
  ...file,
  missions: file.missions.filter(
    (mission) =>
      !isFinished(mission) || (mission.finishedAt ?? now) > now - MISSION_LOG_DAYS * DAY_MS,
  ),
});

/** Why an issue cannot be sent on a mission, or none when it can. */
export const sendRefusal = (
  file: MissionsFile,
  planet: string,
  issue: Pick<Issue, 'number' | 'state' | 'pull'>,
): string | undefined => {
  if (issue.pull) return `#${issue.number} is a pull request, not an issue.`;
  if (issue.state !== 'open') return `#${issue.number} is closed.`;
  const unfinished = file.missions.find(
    (mission) =>
      mission.planet === planet && mission.issue.number === issue.number && !isFinished(mission),
  );
  return unfinished === undefined
    ? undefined
    : `#${issue.number} is on a mission already (${unfinished.state}).`;
};

/** The running mission, if any. */
export const runningMission = (file: MissionsFile): Mission | undefined =>
  file.missions.find(isRunning);

const turnOf = (mission: Mission): number => mission.turn ?? mission.sentAt;

/** The queued missions in the owner's order; without one, oldest first. */
export const missionQueue = (file: MissionsFile): ReadonlyArray<Mission> =>
  file.missions
    .filter((mission) => mission.state === 'queued')
    .sort((a, b) => turnOf(a) - turnOf(b));

/**
 * The file with its mission queue in the order of `ids`; none when `ids` are not exactly the
 * queued missions. The turns are dealt out again, so a mission sent later still waits last.
 */
export const reorderQueue = (
  file: MissionsFile,
  ids: ReadonlyArray<string>,
): MissionsFile | undefined => {
  const queue = missionQueue(file);
  const chosen = new Set(ids);
  if (
    ids.length !== queue.length ||
    chosen.size !== ids.length ||
    !queue.every((mission) => chosen.has(mission.id))
  ) {
    return undefined;
  }
  const turns = new Map<string, number>();
  let last = -Infinity;
  queue.forEach((mission, place) => {
    // Missions sent at the same moment still need turns of their own.
    last = Math.max(turnOf(mission), last + 1);
    turns.set(ids[place] ?? mission.id, last);
  });
  return {
    ...file,
    missions: file.missions.map((mission) => {
      const turn = turns.get(mission.id);
      return turn === undefined ? mission : { ...mission, turn };
    }),
  };
};

/** The mission whose turn it is: the first queued one, when none is running or lost. */
export const nextMission = (file: MissionsFile): Mission | undefined =>
  runningMission(file) === undefined ? missionQueue(file)[0] : undefined;

/** The worktree an earlier, finished mission of the same issue kept, for a mission sent again. */
export const keptWorktree = (file: MissionsFile, mission: Mission): MissionWorktree | undefined =>
  file.missions
    .filter(
      (other) =>
        other.id !== mission.id &&
        other.planet === mission.planet &&
        other.issue.number === mission.issue.number &&
        (other.state === 'failed' || other.state === 'aborted') &&
        other.worktree !== undefined,
    )
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))[0]?.worktree;

/** The mission log: finished missions, newest first. */
export const missionLog = (file: MissionsFile): ReadonlyArray<Mission> =>
  file.missions.filter(isFinished).sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));

/** Whether a finished mission finished after the owner last opened the log. */
export const isNewInLog = (file: MissionsFile, mission: Mission): boolean =>
  isFinished(mission) && (mission.finishedAt ?? 0) > file.seenAt;

/** How many finished missions are new since the owner last opened the log. */
export const newInLog = (file: MissionsFile): number =>
  file.missions.filter((mission) => isNewInLog(file, mission)).length;

/** What the server reads about a running mission to tell its state. */
export interface MissionFacts {
  /** Its agent as the multiplexer has it now; none when the agent is gone. */
  readonly agent: { readonly status: string } | undefined;
  /** The pull request its agent attached on its repository, with its state on Gitea. */
  readonly pullRequest:
    | (MissionPullRequest & { readonly state: 'open' | 'closed' | 'merged' })
    | undefined;
  /** When its Claude's reached usage limit resets; none while no limit is reached (spec 038). */
  readonly limitedUntil?: number | undefined;
}

/** The next step of a running mission. */
export type MissionStep =
  | { readonly _tag: 'Stay' }
  | {
      readonly _tag: 'Move';
      readonly state: 'working' | 'waiting' | 'pull-request';
      /** Set while Claude's usage limit holds it, cleared after (spec 038). */
      readonly limitedUntil?: number | undefined;
    }
  | { readonly _tag: 'Lost' }
  | { readonly _tag: 'Merged'; readonly pullRequest: MissionPullRequest }
  | { readonly _tag: 'Failed'; readonly reason: string };

/**
 * The step a running mission takes from the facts: merged or closed pull requests end it, a gone
 * agent loses it, an attached pull request moves it on, and the agent's status says whether it
 * waits on the owner. A lost mission stays lost until the owner resumes or aborts it.
 */
export const missionStep = (mission: Mission, facts: MissionFacts): MissionStep => {
  if (mission.state === 'lost') return { _tag: 'Stay' };
  const pull = facts.pullRequest;
  if (pull?.state === 'merged') {
    return { _tag: 'Merged', pullRequest: { number: pull.number, url: pull.url } };
  }
  if (pull?.state === 'closed') {
    return { _tag: 'Failed', reason: `Pull request #${pull.number} was closed without merging.` };
  }
  if (facts.agent === undefined) return { _tag: 'Lost' };
  // Claude waits for its usage limit to reset and goes on by itself (spec 038, requirement 17).
  if (facts.limitedUntil !== undefined) {
    return mission.state === 'waiting' && mission.limitedUntil === facts.limitedUntil
      ? { _tag: 'Stay' }
      : { _tag: 'Move', state: 'waiting', limitedUntil: facts.limitedUntil };
  }
  const state =
    pull !== undefined ? 'pull-request' : facts.agent.status === 'blocked' ? 'waiting' : 'working';
  if (mission.limitedUntil !== undefined) return { _tag: 'Move', state, limitedUntil: undefined };
  return state === mission.state ? { _tag: 'Stay' } : { _tag: 'Move', state };
};

/**
 * Why the owner may not change a mission's model now (spec 072): only a mission that waits in the
 * mission queue for its agent takes a new one. None when the change is allowed.
 */
export const modelChangeRefusal = (mission: Mission): string | undefined => {
  if (mission.state !== 'queued') return 'The mission has started.';
  if (mission.deploy !== undefined) return 'The mission waits to deploy; it starts no agent.';
  return undefined;
};

/** The mission with `id` changed by `change`; the others as they are. */
export const updateMission = (
  file: MissionsFile,
  id: string,
  change: (mission: Mission) => Mission,
): MissionsFile => ({
  ...file,
  missions: file.missions.map((mission) => (mission.id === id ? change(mission) : mission)),
});

const LANE_STEPS: Record<Lane, string> = {
  hop: 'This is a hop: flight-implement (the change itself, one task) and then flight-ship.',
  'full-flight':
    'This is a full flight: flight-grill, flight-spec, flight-plan, flight-tasks, flight-verify, flight-implement and flight-ship.',
};

/** The gate before the merge: CI, or on a planet without CI its verify command (spec 072). */
const mergeLine = (withoutCi: { readonly verify: string } | undefined): string =>
  withoutCi === undefined
    ? "- Merge the pull request yourself once CI is green, as the mission bot (comms-mission skill), unless the flight rules' stops say to ask first."
    : `- This planet has no CI: run \`${withoutCi.verify}\` on your branch and merge the pull request yourself only once it passes, as the mission bot (comms-mission skill), unless the flight rules' stops say to ask first. A failing verify gets three attempts to fix; then ask the owner.`;

/**
 * The first prompt of a mission's agent: the flight rules, its lane, the issue with its text, and
 * what being on a mission means. `continued` when it starts in the worktree of an earlier mission;
 * `withoutCi` names the verify command of a planet without CI (spec 072).
 */
export const missionPrompt = (input: {
  readonly lane: Lane;
  readonly issue: Pick<Issue, 'number' | 'title' | 'body'> & { readonly url: string };
  readonly repository: RepositoryName;
  readonly continued: boolean;
  readonly withoutCi?: { readonly verify: string } | undefined;
}): string =>
  [
    `You are on a mission for Pocket Comms: carry out issue #${input.issue.number} of ${input.repository.owner}/${input.repository.name} on your own.`,
    '',
    `Load the flight-rules skill and follow it. ${LANE_STEPS[input.lane]}`,
    'Load the comms-mission skill too: it says how you work on a mission.',
    '',
    'On a mission:',
    '- Ask the owner with your question tool, as always, and also post every question, and in a full flight the confirmed grilling summary, as a comment on the issue (comms-mission skill).',
    '- Attach your pull request to this conversation with the comms-attach-pull-request skill.',
    mergeLine(input.withoutCi),
    '- Never deploy.',
    '- Report your outcome in one paragraph with the comms-mission skill: done right before the merge call, or failed when you cannot go on.',
    ...(input.continued
      ? [
          '',
          'An earlier mission of this issue stopped in this worktree. Continue from your branch: read its commits and any pull request first.',
        ]
      : []),
    '',
    `Issue #${input.issue.number}: ${input.issue.title}`,
    input.issue.url,
    '',
    input.issue.body.trim() === '' ? '(The issue has no description.)' : input.issue.body,
  ].join('\n');

/** The comment the bot leaves when a mission starts. */
export const startComment = (lane: Lane, continued: boolean): string =>
  `Mission started (${lane === 'hop' ? 'hop' : 'full flight'})${continued ? ', continuing from the kept worktree' : ''}. Pocket Comms follows it in Mission Control.`;

/** The comment the bot leaves when a mission ends without a merge. */
export const endComment = (state: 'failed' | 'aborted', reason: string): string =>
  state === 'aborted'
    ? `Mission aborted: ${reason} The branch and the worktree are kept; sending the issue again continues from them.`
    : `Mission failed: ${reason} The branch and the worktree are kept; sending the issue again continues from them.`;

// ---- Deploy (spec 036) ---------------------------------------------------------------------

/** The planet's missions that wait for the owner to deploy, oldest first. */
export const awaitingDeploy = (file: MissionsFile, planet: string): ReadonlyArray<Mission> =>
  file.missions
    .filter((mission) => mission.planet === planet && mission.state === 'awaiting-deploy')
    .sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));

/**
 * Whether the planet's next merge must wait for the owner too: a mission waits for the owner's
 * Deploy, or one is queued by it (spec 036, requirement 8).
 */
export const planetWaitsForOwner = (file: MissionsFile, planet: string): boolean =>
  file.missions.some(
    (mission) =>
      mission.planet === planet &&
      (mission.state === 'awaiting-deploy' ||
        (mission.deploy !== undefined && !isFinished(mission))),
  );

/**
 * Whether a mission asks the owner to act: it waits on the owner or for its own Deploy, or it is
 * the deploy failure that pauses its planet now (`pausing`).
 */
export const missionNeedsOwner = (
  mission: Pick<Mission, 'state' | 'deployWith'>,
  pausing: boolean,
): boolean =>
  mission.state === 'waiting' ||
  (mission.state === 'awaiting-deploy' && mission.deployWith === undefined) ||
  pausing;

/**
 * Whether a finished mission is a failed release or deploy, which pauses its planet (spec 037,
 * requirement 6): rolled back, down, deploy lost, or failed with the releases it tried. An
 * agent's failure has no releases.
 */
export const isDeployFailure = (mission: Mission): boolean =>
  mission.state === 'rolled-back' ||
  mission.state === 'down' ||
  mission.state === 'deploy-lost' ||
  (mission.state === 'failed' && mission.versions !== undefined);

/**
 * The tags of the planet's failed releases and deploys (issue 143): pushed perhaps, but not
 * released, so the next release plan does not start from them. A tag a later mission deployed,
 * such as one whose push was refused before, is released, and so is one a failed mission
 * deployed before its failure (issue 144).
 */
export const unreleasedTags = (file: MissionsFile, planet: string): ReadonlySet<string> => {
  const ofPlanet = file.missions.filter((mission) => mission.planet === planet);
  const live = new Set(ofPlanet.flatMap(liveTags));
  return new Set(
    ofPlanet.flatMap((mission) =>
      isDeployFailure(mission) ? notLiveTags(mission).filter((tag) => !live.has(tag)) : [],
    ),
  );
};

/**
 * The releases that already hold a waiting mission's merge (spec 046): of each release whose paths
 * the merge changed (`files`), the oldest released tag among `containing`, the tags that contain
 * the merge, in the order of `releases`. A tag of no release, or a failed release (`unreleased`),
 * counts for none.
 */
export const shippedIn = (
  releases: ReadonlyArray<Pick<Release, 'tag' | 'paths'>>,
  files: ReadonlyArray<string>,
  containing: ReadonlyArray<string>,
  unreleased: ReadonlySet<string>,
): ReadonlyArray<string> =>
  releases.flatMap((release) => {
    if (!touches(release.paths, files)) return [];
    const [oldest] = containing
      .filter((tag) => !unreleased.has(tag))
      .flatMap((tag) => {
        const version = versionOfTag(release.tag, tag);
        return version === undefined ? [] : [{ tag, version }];
      })
      .sort((a, b) => compareVersions(a.version, b.version));
    return oldest === undefined ? [] : [oldest.tag];
  });

/** The planet's latest finished deploy: deployed or a deploy failure; none before the first. */
export const lastDeploy = (file: MissionsFile, planet: string): Mission | undefined =>
  file.missions
    .filter(
      (mission) =>
        mission.planet === planet && (mission.state === 'deployed' || isDeployFailure(mission)),
    )
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))[0];

/**
 * The deploy failure that pauses the planet now: its latest deploy, when that failed and the owner
 * did not resume it. Whether its fix issue is closed is a fact of Gitea, read elsewhere.
 */
export const pausingDeploy = (file: MissionsFile, planet: string): Mission | undefined => {
  const latest = lastDeploy(file, planet);
  return latest !== undefined && isDeployFailure(latest) && latest.resumedAt === undefined
    ? latest
    : undefined;
};

/** How each release outcome is worded in the mission log and a fix issue (issue 144). */
export const RELEASE_OUTCOME_WORDS: Readonly<Record<ReleaseOutcome, string>> = {
  deployed: 'deployed',
  released: 'released',
  'not-started': 'not started',
  'rolled-back': 'rolled back',
  down: 'down',
  'deploy-lost': 'deploy lost',
  failed: 'failed',
};

/**
 * What a failed mission's other releases did (issue 144): the deploys before the failure stay,
 * and the deploys after it did not start.
 */
export const otherReleasesWords = (
  results: ReadonlyArray<ReleaseResult>,
): ReadonlyArray<string> => {
  const tagsWith = (outcome: ReleaseOutcome) =>
    results.flatMap((result) => (result.outcome === outcome ? [result.tag] : []));
  const deployed = tagsWith('deployed');
  const notStarted = tagsWith('not-started');
  const failing = results.some(
    (result) =>
      result.outcome !== 'deployed' &&
      result.outcome !== 'released' &&
      result.outcome !== 'not-started',
  );
  return [
    ...(deployed.length === 0
      ? []
      : [
          deployed.length === 1
            ? `${deployed.join(', ')} was deployed before it and stays.`
            : `${deployed.join(', ')} were deployed before it and stay.`,
        ]),
    // Not started says something only next to a deploy that went through.
    ...(notStarted.length === 0 || deployed.length === 0 || !failing
      ? []
      : [`${notStarted.join(', ')} ${notStarted.length === 1 ? 'was' : 'were'} not deployed.`]),
  ];
};

/** What a deploy failure tells: the title of its notification and the words of its fix issue. */
export const failureWords = (
  state: 'rolled-back' | 'failed' | 'down' | 'deploy-lost',
  planet: string,
): { readonly title: string; readonly next: string } => {
  switch (state) {
    case 'rolled-back':
      return {
        title: `Deploy rolled back: ${planet}`,
        next: 'The previous version runs again.',
      };
    case 'down':
      return {
        title: `${planet} is down: deploy and rollback failed`,
        next: 'The rollback was not healthy either: the app may be down. Check it by hand now.',
      };
    case 'deploy-lost':
      return {
        title: `Deploy lost: ${planet}`,
        next: 'Whether the deploy went through is unknown: check the app and the version pinned in pocket-cloud by hand.',
      };
    case 'failed':
      return { title: `Release failed: ${planet}`, next: 'Nothing was deployed.' };
  }
};
