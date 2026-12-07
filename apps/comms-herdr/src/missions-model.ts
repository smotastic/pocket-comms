import type { Missions } from '@pocket-comms/comms-contract';
import type { Mission } from './comms.js';

export interface MissionGroup {
  readonly title: 'Running' | 'Queue' | 'Log';
  readonly missions: ReadonlyArray<Mission>;
}

/** How many missions of the log the column shows: the newest ones. */
export const LOG_SHOWN = 10;

/**
 * The missions as the column groups them (spec 057, requirement 12): the running mission, the
 * mission queue in its order, then the newest of the mission log. An empty group is left out.
 */
export const groupMissions = (missions: typeof Missions.Type): ReadonlyArray<MissionGroup> => {
  const groups: Array<MissionGroup> = [
    { title: 'Running', missions: missions.running === undefined ? [] : [missions.running] },
    { title: 'Queue', missions: missions.queue },
    {
      title: 'Log',
      missions: [...missions.log].sort((a, b) => b.sentAt - a.sentAt).slice(0, LOG_SHOWN),
    },
  ];
  return groups.filter((group) => group.missions.length > 0);
};

/** A mission's state in words, as its badge shows it. */
export const stateLabel = (state: Mission['state']): string => state.replace('-', ' ');

/** A lane in words. */
export const laneLabel = (lane: Mission['lane']): string =>
  lane === 'full-flight' ? 'Full flight' : 'Hop';
