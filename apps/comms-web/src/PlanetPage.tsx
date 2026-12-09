import {
  AgentList,
  Alert,
  AppBar,
  Button,
  Card,
  IconButton,
  Inline,
  Link,
  List,
  ListItem,
  Page,
  SectionHeader,
  Stack,
  Tag,
  Text,
  type Hue,
} from '@smotastic/pocket-design';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AgentItem } from './AgentItem.js';
import { BrainstormAction } from './Brainstorm.js';
import type {
  AgentView,
  CommsClient,
  IssueListView,
  IssueView,
  OverviewView,
  TaskCreatedView,
} from './comms-client.js';
import {
  issuesKey,
  issuesQuery,
  missionsQuery,
  overviewQuery,
  planetsQuery,
} from './comms-queries.js';
import { CloseIssue } from './CloseIssue.js';
import { FORGE_NAMES } from './forge-names.js';
import { SendOnMission } from './SendOnMission.js';
import { ImplementIssue } from './ImplementIssue.js';
import { groupIssues, shownLabels } from './issue-groups.js';
import { STATUS_LABELS } from './labels.js';
import { useNow, useOverviewLive } from './live.js';
import { NewTask } from './NewTask.js';
import { PreflightCard } from './PreflightCard.js';
import { filterOverview } from './planet-agents.js';
import { planetMissions } from './planet-missions.js';
import { PlanetMissions } from './PlanetMissions.js';
import { planetHue } from './rows.js';
import { ago } from './since.js';
import { StartAgentSheet, type WorktreeToStart } from './StartAgentSheet.js';
import { startedNotice } from './started.js';
import { StatusBadge } from './StatusBadge.js';

export interface PlanetPageProps {
  readonly client: CommsClient;
  readonly planet: string;
  /** Shown when the page opens, such as what a start from the planets sheet left to say. */
  readonly notice?: string | undefined;
  readonly onBack: () => void;
  /** Opens the conversation of an agent New task or Implement with Claude started, with a note. */
  readonly onStarted: (ref: string, note: string | undefined) => void;
  /** Opens a mission's Details in Mission Control (spec 069). */
  readonly onMission: (id: string) => void;
}

const updated = (at: number, now: number) => `Updated ${ago(at, now)}`;

const agentHref = (ref: string, search = '') => `/agents/${encodeURIComponent(ref)}${search}`;

const IssueRow = ({
  issue,
  now,
  onImplement,
  onSend,
  onClose,
  onStartAgent,
}: {
  readonly issue: IssueView;
  readonly now: number;
  readonly onImplement: () => void;
  /** Sends the issue on a mission (spec 035). */
  readonly onSend: () => void;
  readonly onClose: () => void;
  /** Starts an agent in the issue's worktree on `branch`, which has none (spec 032). */
  readonly onStartAgent: (branch: string) => void;
}) => (
  <ListItem>
    <Stack gap="xs">
      <Link emphasis="strong" external href={issue.url}>
        #{issue.number} {issue.title}
      </Link>
      <Inline gap="xs">
        {shownLabels(issue).map((label) => (
          <Tag key={label}>{label}</Tag>
        ))}
        <Text as="span" tone="muted" size="sm">
          {updated(issue.updatedAt, now)}
        </Text>
      </Inline>
      {issue.work.map((work) =>
        work.agents.length === 0 ? (
          <Inline key={work.branch} gap="xs">
            <Text as="span" tone="muted" size="sm">
              {work.branch} · no agent running
            </Text>
            {work.recovery === 'start-agent' ? (
              <Button size="sm" variant="secondary" onClick={() => onStartAgent(work.branch)}>
                Start an agent here
              </Button>
            ) : null}
          </Inline>
        ) : (
          work.agents.map((agent) => (
            <Inline key={agent.ref} gap="xs">
              <Link href={agentHref(agent.ref)}>{agent.ref}</Link>
              <Text as="span" size="sm">
                is working on this
              </Text>
              <StatusBadge tone={agent.status} label={STATUS_LABELS[agent.status]} />
              {work.recovery === 'resume' ? (
                <Link emphasis="strong" href={agentHref(agent.ref)}>
                  Resume: the task was not sent
                </Link>
              ) : null}
              {work.recovery === 'send-issue-task' ? (
                <Link href={agentHref(agent.ref, '?task=issue')}>Send the issue’s task…</Link>
              ) : null}
            </Inline>
          ))
        ),
      )}
      <Inline gap="xs">
        <Button size="sm" variant="secondary" onClick={onImplement}>
          Implement with Claude
        </Button>
        <Button size="sm" variant="secondary" onClick={onSend}>
          Send on a mission
        </Button>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </Inline>
    </Stack>
  </ListItem>
);

const Issues = ({
  list,
  now,
  onImplement,
  onSend,
  onClose,
  onStartAgent,
}: {
  readonly list: IssueListView;
  readonly now: number;
  readonly onImplement: (issue: IssueView) => void;
  readonly onSend: (issue: IssueView) => void;
  readonly onClose: (issue: IssueView) => void;
  readonly onStartAgent: (worktree: WorktreeToStart) => void;
}) => {
  if (list._tag === 'ForgeNotReachable') {
    return (
      <Alert>{list.reason ?? "The forge's CLI on this machine cannot reach the forge."}</Alert>
    );
  }
  if (list._tag === 'NoForge') {
    return (
      <Text tone="muted">
        {`This planet has no forge Pocket Comms can reach, so it has no issues to show.${
          list.reason === undefined ? '' : ` ${list.reason}`
        }`}
      </Text>
    );
  }
  if (list.issues.length === 0) return <Text tone="muted">No open issues.</Text>;
  const { inProgress, open } = groupIssues(list.issues);
  const group = (title: string, label: string, issues: ReadonlyArray<IssueView>) =>
    issues.length === 0 ? null : (
      <Stack gap="xs">
        <SectionHeader title={title} count={issues.length} level={3} />
        <List aria-label={label}>
          {issues.map((issue) => (
            <IssueRow
              key={issue.number}
              issue={issue}
              now={now}
              onImplement={() => onImplement(issue)}
              onSend={() => onSend(issue)}
              onClose={() => onClose(issue)}
              onStartAgent={(branch) => onStartAgent({ issue, branch })}
            />
          ))}
        </List>
      </Stack>
    );
  // The issues being worked on first (spec 015), then the others.
  return (
    <Stack gap="md">
      {group('In progress', 'Issues in progress', inProgress)}
      {group('Open', 'Open issues', open)}
    </Stack>
  );
};

/** The planet's agents from the overview: those in Needs you first, then the others. */
const agentsOf = (overview: OverviewView, planet: string) => {
  const mine = filterOverview(overview, planet);
  return [...mine.needsYou, ...mine.groups.flatMap((group) => group.agents)];
};

const Agents = ({
  agents,
  hue,
  now,
}: {
  readonly agents: ReadonlyArray<AgentView>;
  /** The planet's colour. */
  readonly hue: Hue;
  readonly now: number;
}) => (
  <Card>
    <section aria-label="Agents">
      <Stack gap="xs">
        <SectionHeader title="Agents" count={agents.length} />
        {agents.length === 0 ? <Text tone="muted">No agents are running.</Text> : null}
        {agents.length === 0 ? null : (
          <AgentList label="Agents of the planet">
            {agents.map((agent) => (
              <AgentItem key={agent.paneId} agent={agent} hue={hue} withPlanet={false} now={now} />
            ))}
          </AgentList>
        )}
      </Stack>
    </section>
  </Card>
);

/**
 * `/planets/$planet`: the planet's agents, its open issues on its forge with Implement with Claude
 * (spec 006) and Close (spec 010), and a new task in it (spec 008). The agents update live.
 */
export const PlanetPage = ({
  client,
  planet,
  notice: initialNotice,
  onBack,
  onStarted,
  onMission,
}: PlanetPageProps) => {
  useOverviewLive(client);
  const overview = useQuery(overviewQuery(client));
  const planets = useQuery(planetsQuery(client));
  const issues = useQuery(issuesQuery(client, planet));
  const missions = useQuery(missionsQuery(client));
  const queryClient = useQueryClient();
  const [implementing, setImplementing] = useState<IssueView | undefined>(undefined);
  const [closing, setClosing] = useState<IssueView | undefined>(undefined);
  const [sending, setSending] = useState<IssueView | undefined>(undefined);
  const [startingIn, setStartingIn] = useState<WorktreeToStart | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState(initialNotice);
  const now = useNow();
  const repository = issues.data?._tag === 'Listed' ? issues.data.repository : undefined;
  const unknown = planets.data !== undefined && !planets.data.some(({ name }) => name === planet);
  const back = <IconButton icon="back" label="Back to all agents" onClick={onBack} />;
  // A start without a running agent says so here; a running one opens its conversation.
  const started = (created: TaskCreatedView) => {
    if (created.agent?.started === true) onStarted(created.agent.ref, created.agent.note);
    else setNotice(startedNotice(created));
  };

  if (unknown) {
    return (
      <>
        <AppBar start={back} title={planet} end={<BrainstormAction />} />
        <Page>
          <Text>{planet} is not a planet.</Text>
        </Page>
      </>
    );
  }

  return (
    <>
      <AppBar
        start={back}
        title={planet}
        {...(repository === undefined
          ? {}
          : {
              subtitle: `${repository.owner}/${repository.name} on ${FORGE_NAMES[repository.forge]}`,
            })}
        end={
          <>
            <BrainstormAction />
            <IconButton
              icon="plus"
              label="New task"
              onClick={() => {
                setNotice(undefined);
                setCreating(true);
              }}
            />
          </>
        }
      />
      <NewTask
        client={client}
        planet={planet}
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(created) => {
          setCreating(false);
          started(created);
        }}
      />
      <ImplementIssue
        client={client}
        planet={planet}
        issue={implementing}
        onClose={() => setImplementing(undefined)}
        onStarted={(created) => {
          setImplementing(undefined);
          void queryClient.invalidateQueries({ queryKey: issuesKey(planet) });
          started(created);
        }}
      />
      <SendOnMission
        client={client}
        planet={planet}
        issue={sending}
        onClose={() => setSending(undefined)}
        onSent={(mission) => {
          setSending(undefined);
          setNotice(`#${mission.issue.number} is on a mission: ${mission.state}.`);
        }}
      />
      <StartAgentSheet
        client={client}
        planet={planet}
        worktree={startingIn}
        onClose={() => setStartingIn(undefined)}
        onStarted={(created) => {
          setStartingIn(undefined);
          void queryClient.invalidateQueries({ queryKey: issuesKey(planet) });
          started(created);
        }}
      />
      <CloseIssue
        client={client}
        planet={planet}
        forge={repository?.forge}
        issue={closing}
        onClose={() => setClosing(undefined)}
        onClosed={(number) => {
          setClosing(undefined);
          setNotice(`#${number} closed.`);
          void queryClient.invalidateQueries({ queryKey: issuesKey(planet) });
        }}
      />
      <Page>
        <Stack gap="md">
          {notice === undefined ? null : (
            <div role="status">
              <Text>{notice}</Text>
            </div>
          )}
          <PlanetMissions
            missions={
              missions.data === undefined ? undefined : planetMissions(missions.data, planet)
            }
            // A failed refresh keeps the missions it read before.
            error={missions.data === undefined ? missions.error?.message : undefined}
            onOpen={(mission) => onMission(mission.id)}
          />
          {overview.error === null ? null : <Alert>{overview.error.message}</Alert>}
          {overview.data === undefined ? (
            overview.isPending ? (
              <Text tone="muted">Loading the agents…</Text>
            ) : null
          ) : (
            <Agents
              agents={agentsOf(overview.data, planet)}
              hue={planetHue(planet, planets.data?.map(({ name }) => name) ?? [])}
              now={now}
            />
          )}
          <PreflightCard client={client} planet={planet} onUnregistered={onBack} />
          <section aria-label="Issues">
            <Stack gap="xs">
              <SectionHeader title="Issues" />
              {issues.error === null ? null : <Alert>{issues.error.message}</Alert>}
              {issues.isPending ? <Text tone="muted">Loading the issues…</Text> : null}
              {issues.data === undefined ? null : (
                <Issues
                  list={issues.data}
                  now={now}
                  onImplement={(issue) => {
                    setNotice(undefined);
                    setImplementing(issue);
                  }}
                  onSend={(issue) => {
                    setNotice(undefined);
                    setSending(issue);
                  }}
                  onClose={(issue) => {
                    setNotice(undefined);
                    setClosing(issue);
                  }}
                  onStartAgent={(worktree) => {
                    setNotice(undefined);
                    setStartingIn(worktree);
                  }}
                />
              )}
            </Stack>
          </section>
        </Stack>
      </Page>
    </>
  );
};
