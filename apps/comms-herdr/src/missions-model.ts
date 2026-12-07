import type { Missions } from '@pocket-comms/comms-contract';
import type { Mission } from './comms.js';
import { badgesOf } from './planet-model.js';

/** An open issue as the Missions tab lists it. */
export interface OpenIssue {
  readonly number: number;
  readonly title: string;
  /** The branch the app suggests for working on the issue. */
  readonly branch?: string;
}

/** An open issue of a planet, with the mission it is on, if any. */
export interface PlanetIssue extends OpenIssue {
  readonly mission?: { readonly state: Mission['state']; readonly lane: Mission['lane'] };
}

/** A registered planet as the Missions tab shows it: collapsed, or open with its issues. */
export interface PlanetRow {
  readonly name: string;
  readonly open: boolean;
  /** The planet's preflight result, or none read yet (spec 063). */
  readonly preflight: 'go' | 'no-go' | undefined;
  /** How many of its missions run and wait in the queue. */
  readonly badges: { readonly running: number; readonly queued: number };
  /** The open issues, why there are none to list, or none read yet. */
  readonly issues: ReadonlyArray<PlanetIssue> | string | undefined;
}

/**
 * The Missions tab (spec 057, changed by the owner on 2026-12-07): each registered planet, and
 * under an open one its open issues, the work it can send on missions. An issue that is on the
 * running mission or in the mission queue shows that mission instead of the send buttons.
 */
export const planetRows = (options: {
  readonly planets: ReadonlyArray<string>;
  readonly open: ReadonlySet<string>;
  readonly issues: ReadonlyMap<string, ReadonlyArray<OpenIssue> | string>;
  readonly missions: typeof Missions.Type | undefined;
  readonly preflights?: ReadonlyMap<string, 'go' | 'no-go'>;
}): ReadonlyArray<PlanetRow> => {
  const active = [
    ...(options.missions?.running === undefined ? [] : [options.missions.running]),
    ...(options.missions?.queue ?? []),
  ];
  return options.planets.map((name) => {
    const issues = options.issues.get(name);
    return {
      name,
      open: options.open.has(name),
      preflight: options.preflights?.get(name),
      badges: badgesOf(options.missions, name),
      issues:
        issues === undefined || typeof issues === 'string'
          ? issues
          : issues.map((issue) => {
              const mission = active.find(
                (one) => one.planet === name && one.issue.number === issue.number,
              );
              return mission === undefined
                ? issue
                : { ...issue, mission: { state: mission.state, lane: mission.lane } };
            }),
    };
  });
};

/** A mission's state in words, as its badge shows it. */
export const stateLabel = (state: Mission['state']): string => state.replace('-', ' ');

/** A lane in words. */
export const laneLabel = (lane: Mission['lane']): string =>
  lane === 'full-flight' ? 'Full flight' : 'Hop';
