import type { Missions, Overview } from '@pocket-comms/comms-contract';
import type { Mission } from './comms.js';

// The planet dialog and the planet badges (spec 063).

/** How many missions of a planet's log the dialog shows: the newest ones. */
export const PLANET_LOG_SHOWN = 5;

export interface PlanetMissions {
  readonly running: Mission | undefined;
  readonly queued: ReadonlyArray<Mission>;
  readonly log: ReadonlyArray<Mission>;
}

/** A planet's missions: the running one if it is the planet's, its queued ones, its newest log. */
export const missionsOf = (
  missions: typeof Missions.Type | undefined,
  planet: string,
): PlanetMissions => {
  const running = missions?.running ?? undefined;
  return {
    running: running?.planet === planet ? running : undefined,
    queued: (missions?.queue ?? []).filter((mission) => mission.planet === planet),
    log: [...(missions?.log ?? [])]
      .filter((mission) => mission.planet === planet)
      .sort((a, b) => b.sentAt - a.sentAt)
      .slice(0, PLANET_LOG_SHOWN),
  };
};

/** The badges on a planet's header: how many missions run and how many wait in the queue. */
export const badgesOf = (missions: typeof Missions.Type | undefined, planet: string) => {
  const of = missionsOf(missions, planet);
  return { running: of.running === undefined ? 0 : 1, queued: of.queued.length };
};

type Agent = (typeof Overview.Type)['needsYou'][number];

/** The web app's group key of the agents in no planet. */
const OTHER_KEY = 'other';

/** A planet's agents, as the web app narrows the overview: those that need you first. */
export const agentsOf = (
  overview: typeof Overview.Type | undefined,
  planet: string,
): ReadonlyArray<Agent> => {
  if (overview === undefined) return [];
  const needsYou = overview.needsYou.filter((agent) => agent.planet === planet);
  const others = overview.groups
    .filter((group) => group.key !== OTHER_KEY && group.name === planet)
    .flatMap((group) => group.agents);
  const seen = new Set(needsYou.map((agent) => agent.ref));
  return [...needsYou, ...others.filter((agent) => !seen.has(agent.ref))];
};
