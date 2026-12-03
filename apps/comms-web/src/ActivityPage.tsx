import {
  AgentList,
  AgentRow,
  Alert,
  AppBar,
  IconButton,
  IconLinkButton,
  Inline,
  LiveIndicator,
  Page,
  Stack,
  Text,
} from '@smotastic/pocket-design';
import { useQuery } from '@tanstack/react-query';
import { activityTarget, activityText, activityTone } from './activity.js';
import { BrainstormAction } from './Brainstorm.js';
import type { ActivityEventView, CommsClient } from './comms-client.js';
import { activityQuery, planetsQuery } from './comms-queries.js';
import { useActivityLive, useNow } from './live.js';
import { planetHue } from './rows.js';
import { since } from './since.js';
import { statusDot } from './StatusBadge.js';

export interface ActivityPageProps {
  readonly client: CommsClient;
  readonly onBack: () => void;
}

/** Where a row leads, as `AgentRow` takes it; an event that leads nowhere is a plain row. */
const linkOf = (event: ActivityEventView) => {
  const target = activityTarget(event);
  if (target === undefined) return {};
  return target.to === 'agent'
    ? { href: `/agents/${encodeURIComponent(target.ref)}` }
    : { href: `/planets/${encodeURIComponent(target.planet)}` };
};

/** One event as an agent row: who, what happened and when. */
const ActivityItem = ({
  event,
  planets,
  now,
}: {
  readonly event: ActivityEventView;
  /** Every planet's name, in the order that gives each its colour. */
  readonly planets: ReadonlyArray<string>;
  readonly now: number;
}) => {
  const { agent } = event;
  const name = agent.name ?? agent.workspace;
  return (
    <AgentRow
      {...linkOf(event)}
      // The second line says what happened; the dot only colours it.
      status={statusDot(activityTone(event), '')}
      name={name}
      {...(agent.worktree === undefined || agent.worktree === name
        ? {}
        : { worktree: agent.worktree })}
      project={agent.planet ?? agent.workspace}
      hue={planetHue(agent.planet, planets)}
      title={activityText(event)}
      since={since(event.at, now)}
    />
  );
};

/**
 * `/activity`: what happened across the agents, newest first. An event opens its agent's
 * conversation, or its planet when the agent is gone. It updates live.
 */
export const ActivityPage = ({ client, onBack }: ActivityPageProps) => {
  const { live } = useActivityLive(client);
  const activity = useQuery(activityQuery(client));
  const planets = useQuery(planetsQuery(client));
  const now = useNow();
  const events = activity.data?.events;

  return (
    <>
      <AppBar
        start={<IconButton icon="back" label="Back to all agents" onClick={onBack} />}
        title="Activity"
        subtitle={<LiveIndicator live={live} label={live ? 'Live' : 'Connecting…'} />}
        end={
          <Inline gap="xs">
            <IconLinkButton icon="book" label="Logbook" href="/logbook?kind=agents" />
            <BrainstormAction />
          </Inline>
        }
      />
      <Page>
        <Stack gap="lg">
          {activity.error === null ? null : <Alert>{activity.error.message}</Alert>}
          {events === undefined ? (
            activity.isPending ? (
              <Text tone="muted">Loading the activity…</Text>
            ) : null
          ) : events.length === 0 ? (
            <Text tone="muted">Nothing happened in the last 24 hours.</Text>
          ) : (
            <AgentList label="Activity">
              {events.map((event) => (
                <ActivityItem
                  key={event.id}
                  event={event}
                  planets={planets.data?.map(({ name }) => name) ?? []}
                  now={now}
                />
              ))}
            </AgentList>
          )}
        </Stack>
      </Page>
    </>
  );
};
