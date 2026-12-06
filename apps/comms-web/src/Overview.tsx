import {
  AgentList,
  Alert,
  AppBar,
  ChipGroup,
  Heading,
  IconButton,
  LiveIndicator,
  Page,
  SectionHeader,
  Stack,
  Text,
} from '@smotastic/pocket-design';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { AgentItem } from './AgentItem.js';
import { BrainstormAction } from './Brainstorm.js';
import type { AgentView, CommsClient } from './comms-client.js';
import { RequestError } from './comms-client.js';
import { missionsQuery, overviewQuery, planetsQuery, usageQuery } from './comms-queries.js';
import { activeFilter, agentsOf, ALL } from './everything-else.js';
import { useMultiplexerName, useNow, useOverviewLive } from './live.js';
import { PlanetsSheet } from './PlanetsSheet.js';
import { planetHue } from './rows.js';
import { startedNotice } from './started.js';
import { UsageSheet } from './UsageSheet.js';
import { startOfToday, usageChip } from './usage-words.js';
import { TodosSection } from './Todos.js';

export interface OverviewProps {
  readonly client: CommsClient;
  /** Opens a planet's page, with a notice to show there. */
  readonly onPlanet: (planet: string, notice?: string) => void;
  /** Opens the conversation of an agent the planets sheet started, with its note. */
  readonly onStarted: (ref: string, note: string | undefined) => void;
  /** Opens the Settings page. */
  readonly onSettings: () => void;
  /** Opens Mission Control (spec 035). */
  readonly onMissions: () => void;
  /** Opens a to-do of the memory core (spec 051). */
  readonly onTodo: (id: string) => void;
  /** Opens the memory core screen (spec 052). */
  readonly onMemory: () => void;
}

const Rows = ({
  label,
  agents,
  planets,
  now,
}: {
  readonly label: string;
  readonly agents: ReadonlyArray<AgentView>;
  /** Every planet's name, in the order that gives each its colour. */
  readonly planets: ReadonlyArray<string>;
  readonly now: number;
}) => (
  <AgentList label={label}>
    {agents.map((agent) => (
      <AgentItem
        key={agent.paneId}
        agent={agent}
        hue={planetHue(agent.planet, planets)}
        withPlanet
        now={now}
      />
    ))}
  </AgentList>
);

/**
 * The overview's title on its compact stage (spec 047): how many agents need the reader, that
 * nobody does, or that none runs; "Agents" while the agents are unknown.
 */
const statusOf = (needs: number, running: number | undefined) =>
  running === undefined
    ? 'Agents'
    : needs > 0
      ? `${String(needs)} ${needs === 1 ? 'needs' : 'need'} you`
      : running === 0
        ? 'No agents are running'
        : 'Nobody needs you';

const Group = ({
  title,
  agents,
  planets,
  now,
  filter,
}: {
  readonly title: string;
  readonly agents: ReadonlyArray<AgentView>;
  /** Every planet's name, in the order that gives each its colour. */
  readonly planets: ReadonlyArray<string>;
  readonly now: number;
  /** Shown under the heading, such as the planet filter. */
  readonly filter?: ReactNode;
}) => (
  <section aria-label={title}>
    <Stack gap="xs">
      <SectionHeader title={title} count={agents.length} />
      {filter}
      <Rows label={title} agents={agents} planets={planets} now={now} />
    </Stack>
  </section>
);

/**
 * `/`: every live agent on a compact stage (spec 047): how many need the reader as the title and
 * every one of them right under the city, then Everything else by planet, narrowed by a planet
 * filter. Its Planets action opens every planet and the activity
 * timeline in a side sheet, and its Settings action opens the Settings page. It updates live.
 * Behind it lies the kit's Starfield, the one screen of comms with a sky you can touch, and on its
 * stage the Relay Station, comms' landmark.
 */
export const Overview = ({
  client,
  onPlanet,
  onStarted,
  onSettings,
  onMissions,
  onTodo,
  onMemory,
}: OverviewProps) => {
  const missions = useQuery(missionsQuery(client));
  const newMissions = missions.data?.newCount ?? 0;
  const { live, unavailable } = useOverviewLive(client);
  const multiplexer = useMultiplexerName();
  const overview = useQuery(overviewQuery(client));
  const planets = useQuery(planetsQuery(client));
  const now = useNow();
  const [chosen, setChosen] = useState(ALL);
  const [planetsOpen, setPlanetsOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const usage = useQuery(usageQuery(client, startOfToday(now))).data;
  const chip = usage === undefined ? undefined : usageChip(usage);

  const away =
    unavailable ??
    (overview.error instanceof RequestError && overview.error.status === 503
      ? overview.error.message
      : undefined);
  const data = overview.data;
  const names = planets.data?.map(({ name }) => name) ?? [];
  const groups = data?.groups ?? [];
  const filter = activeFilter(groups, chosen);
  const running = data === undefined ? undefined : data.needsYou.length + agentsOf(groups).length;
  // A planet that leaves the list is forgotten, so it is not chosen again when it comes back.
  useEffect(() => {
    if (filter !== chosen) setChosen(filter);
  }, [filter, chosen]);

  return (
    <>
      <AppBar
        title="pocket-comms"
        subtitle={<LiveIndicator live={live} label={live ? 'Home server · live' : 'Connecting…'} />}
        end={
          <>
            <BrainstormAction />
            <IconButton icon="cards" label="Planets" onClick={() => setPlanetsOpen(true)} />
            <IconButton icon="book" label="Memory core" onClick={onMemory} />
            <IconButton
              icon="automation"
              label={
                newMissions === 0
                  ? 'Mission Control'
                  : `Mission Control, ${newMissions} new ${newMissions === 1 ? 'mission' : 'missions'}`
              }
              count={newMissions}
              onClick={onMissions}
            />
            <IconButton icon="settings" label="Settings" onClick={onSettings} />
          </>
        }
      />
      <PlanetsSheet
        client={client}
        open={planetsOpen}
        onClose={() => setPlanetsOpen(false)}
        overview={data}
        planets={planets.data?.map(({ name }) => name)}
        planetsError={planets.error?.message}
        onStarted={(planet, created) => {
          setPlanetsOpen(false);
          // A start without a running agent says so on the planet's page.
          if (created.agent?.started === true) onStarted(created.agent.ref, created.agent.note);
          else onPlanet(planet, startedNotice(created));
        }}
      />
      {usage === undefined ? null : (
        <UsageSheet usage={usage} now={now} open={usageOpen} onClose={() => setUsageOpen(false)} />
      )}
      <Page
        kind="home"
        hero="compact"
        landmark="relay-station"
        sky="starfield"
        rain
        {...(running === undefined
          ? {}
          : {
              kicker: {
                label: `Agents · ${String(running)} running`,
                icon: 'automation',
                ...(chip === undefined
                  ? {}
                  : { action: { ...chip, onClick: () => setUsageOpen(true) } }),
              },
            })}
        header={<Heading level={1}>{statusOf(data?.needsYou.length ?? 0, running)}</Heading>}
      >
        <Stack gap="lg">
          {away === undefined ? null : (
            <Alert>
              {multiplexer ?? 'The multiplexer'} is not running. The app keeps trying. ({away})
            </Alert>
          )}
          {overview.error !== null && away === undefined ? (
            <Alert>{overview.error.message}</Alert>
          ) : null}
          {planets.error === null ? null : <Alert>{planets.error.message}</Alert>}
          <TodosSection client={client} onTodo={onTodo} />
          {data === undefined ? (
            overview.isPending ? (
              <Text tone="muted">Loading the agents…</Text>
            ) : null
          ) : (
            <>
              {data.needsYou.length === 0 ? null : (
                <section aria-label="Needs you">
                  <Rows label="Needs you" agents={data.needsYou} planets={names} now={now} />
                </section>
              )}
              {groups.length === 0 ? null : (
                <Group
                  title="Everything else"
                  agents={agentsOf(groups, filter)}
                  planets={names}
                  now={now}
                  filter={
                    groups.length < 2 ? undefined : (
                      <ChipGroup
                        label="Planet"
                        selectionMode="single"
                        layout="row"
                        selected={filter}
                        onSelect={setChosen}
                        items={[
                          { id: ALL, label: 'All' },
                          ...groups.map((group) => ({ id: group.key, label: group.name })),
                        ]}
                      />
                    )
                  }
                />
              )}
            </>
          )}
        </Stack>
      </Page>
    </>
  );
};
