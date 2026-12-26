import { Alert, List, ListRow, SectionHeader, Stack } from '@smotastic/pocket-design';
import type { MissionView } from './comms-client.js';
import { needsOwner, rowState, RUNNING_STATES, stateTone } from './MissionControl.js';

/**
 * A planet's unfinished missions on its page (spec 069): the running one, its queued ones and
 * those that need the owner; a tap opens the mission in Mission Control. Nothing without any.
 */
export const PlanetMissions = ({
  missions,
  error,
  onOpen,
}: {
  /** In the order `planetMissions` gives; undefined until they are read. */
  readonly missions: readonly MissionView[] | undefined;
  /** Why Mission Control's missions could not be read. */
  readonly error: string | undefined;
  readonly onOpen: (mission: MissionView) => void;
}) => {
  if (error !== undefined) return <Alert>{`The missions could not be read: ${error}`}</Alert>;
  if (missions === undefined || missions.length === 0) return null;
  return (
    <section aria-label="Missions">
      <Stack gap="xs">
        <SectionHeader title="Missions" count={missions.length} />
        <List aria-label="The planet's missions">
          {missions.map((mission) => (
            <ListRow
              key={mission.id}
              status={{
                tone: stateTone(mission),
                pulse: RUNNING_STATES.has(mission.state),
              }}
              title={mission.issue.title}
              meta={[
                { text: `#${mission.issue.number}` },
                { text: rowState(mission), tone: stateTone(mission) },
                ...(needsOwner(mission) ? [{ text: 'needs you', tone: 'warning' as const }] : []),
              ]}
              onClick={() => onOpen(mission)}
            />
          ))}
        </List>
      </Stack>
    </section>
  );
};
