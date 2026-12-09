import type { MissionView, MissionsView } from './comms-client.js';
import { needsOwner } from './MissionControl.js';

/** A planet's finished missions that need the owner, oldest first (spec 069, requirement 2). */
const needingOwner = (data: MissionsView, planet: string): readonly MissionView[] =>
  data.log
    .filter((mission) => mission.planet === planet && needsOwner(mission))
    .sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));

/**
 * A planet's unfinished missions (spec 069, requirement 2): its running mission, its queued ones
 * in their order in the mission queue, then those that need the owner.
 */
export const planetMissions = (data: MissionsView, planet: string): readonly MissionView[] => [
  ...(data.running?.planet === planet ? [data.running] : []),
  ...data.queue.filter((mission) => mission.planet === planet),
  ...needingOwner(data, planet),
];

/** The numbers of a planet's issues with a mission in the mission queue. */
export const queuedIssues = (data: MissionsView, planet: string): ReadonlySet<number> =>
  new Set(
    data.queue
      .filter((mission) => mission.planet === planet)
      .map((mission) => mission.issue.number),
  );

/** How many of a planet's unfinished missions run, are queued and need the owner. */
export interface MissionCounts {
  readonly running: number;
  readonly queued: number;
  readonly needsYou: number;
}

export const missionCounts = (data: MissionsView, planet: string): MissionCounts => ({
  running: data.running?.planet === planet ? 1 : 0,
  queued: data.queue.filter((mission) => mission.planet === planet).length,
  needsYou: needingOwner(data, planet).length,
});

/**
 * The counts as parts of a planet's line in the Planets sheet (spec 069, requirement 7); "mission"
 * keeps them apart from the agents' "needs you" in the same line.
 */
export const missionCountWords = ({ running, queued, needsYou }: MissionCounts): string[] => [
  ...(running === 0 ? [] : [`${running} on a mission`]),
  ...(queued === 0 ? [] : [`${queued} queued`]),
  ...(needsYou === 0
    ? []
    : [needsYou === 1 ? '1 mission needs you' : `${needsYou} missions need you`]),
];
