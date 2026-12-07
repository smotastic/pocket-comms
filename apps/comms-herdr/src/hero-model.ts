// The sidebar hero (spec 059, requirements 3 to 5): the Relay Station's beacons and the web app's
// hero text, from the statuses of the agents Herdr runs.

export type AgentStatus = 'working' | 'blocked' | 'done' | 'idle';
export type Beacon = 'on' | 'wait' | 'off';

/** How many beacons the Relay Station has. */
export const BEACONS = 5;

export interface Hero {
  readonly beacons: ReadonlyArray<Beacon>;
  readonly kicker: string;
  readonly heading: string;
  /** The station bobs while any agent works or waits. */
  readonly moving: boolean;
}

export const heroOf = (statuses: ReadonlyArray<AgentStatus>): Hero => {
  const working = statuses.filter((status) => status === 'working').length;
  const waiting = statuses.filter((status) => status === 'blocked').length;
  const beacons = Array.from(
    { length: BEACONS },
    (_, index): Beacon => (index < working ? 'on' : index < working + waiting ? 'wait' : 'off'),
  );
  const heading =
    waiting === 1
      ? '1 needs you'
      : waiting > 1
        ? `${waiting} need you`
        : working > 0
          ? 'Nobody needs you'
          : 'No agents are running';
  return {
    beacons,
    kicker: `Agents · ${working + waiting} running`,
    heading,
    moving: working + waiting > 0,
  };
};
