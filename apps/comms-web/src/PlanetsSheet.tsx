import {
  Alert,
  Button,
  Disclosure,
  IconButton,
  Inline,
  ItemRow,
  Link,
  LinkButton,
  SectionHeader,
  Sheet,
  SheetHeader,
  Stack,
  Text,
} from '@smotastic/pocket-design';
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useState } from 'react';
import type {
  CommsClient,
  IssueListView,
  IssueView,
  MissionsView,
  OverviewView,
  PreflightView,
  TaskCreatedView,
} from './comms-client.js';
import {
  issuesKey,
  issuesQuery,
  missionsQuery,
  otherRepositoriesKey,
  otherRepositoriesQuery,
  planetsKey,
  preflightQuery,
} from './comms-queries.js';
import { stillWorking, useCloseIssue } from './CloseIssue.js';
import { FORGE_NAMES, type ForgeKind } from './forge-names.js';
import { ImplementIssue } from './ImplementIssue.js';
import { IssueCard } from './IssueCard.js';
import { groupIssues, shownLabels } from './issue-groups.js';
import { NewTask } from './NewTask.js';
import { NotificationsRow } from './NotificationsRow.js';
import { missionCounts, missionCountWords, queuedIssues } from './planet-missions.js';
import { SendOnMission } from './SendOnMission.js';

export interface PlanetsSheetProps {
  readonly client: CommsClient;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly overview: OverviewView | undefined;
  /** Every planet's name, in their order; none while they load. */
  readonly planets: ReadonlyArray<string> | undefined;
  /** Why the planets could not be read. */
  readonly planetsError: string | undefined;
  /** Called once Implement or New task started work in a planet. */
  readonly onStarted: (planet: string, created: TaskCreatedView) => void;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * The line under a planet's name: its agents, those in Needs you, its open issues and, once
 * known, its preflight (spec 034) and its unfinished missions by kind (spec 069).
 */
const detailOf = (
  planet: string,
  overview: OverviewView | undefined,
  issues: IssueListView | undefined,
  preflight: PreflightView | undefined,
  missions: MissionsView | undefined,
) => {
  const agents = [
    ...(overview?.needsYou ?? []),
    ...(overview?.groups ?? []).flatMap((group) => group.agents),
  ].filter((agent) => agent.planet === planet);
  const waiting = (overview?.needsYou ?? []).filter((agent) => agent.planet === planet).length;
  return [
    agents.length === 0 ? 'No agents' : plural(agents.length, 'agent', 'agents'),
    ...(waiting === 0 ? [] : [`${waiting} ${waiting === 1 ? 'needs' : 'need'} you`]),
    ...(issues?._tag === 'Listed' ? [plural(issues.issues.length, 'issue', 'issues')] : []),
    ...(preflight === undefined ? [] : [preflight.result === 'go' ? 'Go' : 'No-go']),
    ...(missions === undefined ? [] : missionCountWords(missionCounts(missions, planet))),
  ].join(' · ');
};

/** The live agents on an issue's branches, by name. */
const agentsOn = (issue: IssueView) =>
  issue.work.flatMap((work) => work.agents.map((agent) => agent.ref));

/** One issue as a card whose Close asks in place before it closes the issue. */
const IssueItem = ({
  client,
  planet,
  forge,
  issue,
  queued,
  asking,
  onAsk,
  onImplement,
  onSend,
  onClosed,
}: {
  readonly client: CommsClient;
  readonly planet: string;
  /** The planet's forge, as its issue list names it. */
  readonly forge: ForgeKind;
  readonly issue: IssueView;
  /** Whether the issue has a mission in the mission queue. */
  readonly queued: boolean;
  /** Whether the card asks to close the issue. */
  readonly asking: boolean;
  /** Starts or cancels the question. */
  readonly onAsk: (asking: boolean) => void;
  readonly onImplement: () => void;
  /** Sends the issue on a mission (spec 035). */
  readonly onSend: () => void;
  readonly onClosed: (number: number) => void;
}) => {
  const close = useCloseIssue(client, planet, issue.number, onClosed);
  const busy = agentsOn(issue);
  const working = stillWorking(issue);
  return (
    <IssueCard
      number={issue.number}
      title={issue.title}
      meta={
        busy.length !== 0
          ? `● ${busy.join(', ')} ${busy.length === 1 ? 'is' : 'are'} on it`
          : queued
            ? '◌ Queued for a mission'
            : shownLabels(issue).join(' · ')
      }
      actions={
        <>
          {busy.length === 0 && !queued ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                aria-label={`Implement #${issue.number}`}
                onClick={onImplement}
              >
                Implement
              </Button>
              <Button
                size="sm"
                variant="secondary"
                aria-label={`Send #${issue.number} on a mission`}
                onClick={onSend}
              >
                Send on a mission
              </Button>
            </>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Close #${issue.number}`}
            onClick={() => {
              close.reset();
              onAsk(true);
            }}
          >
            Close
          </Button>
        </>
      }
      {...(asking
        ? {
            question: {
              text: (
                <Stack gap="xs">
                  <Text as="span" size="sm">
                    {`Close #${issue.number} on ${FORGE_NAMES[forge]}?`}
                    {working.length === 0
                      ? ''
                      : ` ${working.join(', ')} ${working.length === 1 ? 'keeps' : 'keep'} running.`}
                  </Text>
                  {close.error === null ? null : <Alert>{close.error.message}</Alert>}
                </Stack>
              ),
              actions: (
                <>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={close.isPending}
                    onClick={() => close.mutate()}
                  >
                    {close.isPending ? 'Closing…' : 'Close issue'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      close.reset();
                      onAsk(false);
                    }}
                  >
                    Cancel
                  </Button>
                </>
              ),
            },
          }
        : {})}
    />
  );
};

const IssueList = ({
  client,
  planet,
  issues,
  queued,
  onImplement,
  onSend,
  onClosed,
}: {
  readonly client: CommsClient;
  readonly planet: string;
  readonly issues: UseQueryResult<IssueListView>;
  /** The numbers of the issues with a mission in the mission queue. */
  readonly queued: ReadonlySet<number>;
  readonly onImplement: (issue: IssueView) => void;
  readonly onSend: (issue: IssueView) => void;
  readonly onClosed: (number: number) => void;
}) => {
  const [asking, setAsking] = useState<number | undefined>(undefined);
  if (issues.error !== null) return <Alert>{issues.error.message}</Alert>;
  if (issues.data === undefined) return <Text tone="muted">Loading the issues…</Text>;
  const list = issues.data;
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
  const groups = groupIssues(list.issues, queued);
  const group = (title: string, issues: ReadonlyArray<IssueView>) =>
    issues.length === 0 ? null : (
      <section aria-label={title}>
        <Stack gap="sm">
          <SectionHeader title={title} count={issues.length} level={3} />
          {issues.map((issue) => (
            <IssueItem
              key={issue.number}
              client={client}
              planet={planet}
              forge={list.repository.forge}
              issue={issue}
              queued={queued.has(issue.number)}
              asking={asking === issue.number}
              onAsk={(ask) => setAsking(ask ? issue.number : undefined)}
              onImplement={() => onImplement(issue)}
              onSend={() => onSend(issue)}
              onClosed={(number) => {
                setAsking(undefined);
                onClosed(number);
              }}
            />
          ))}
        </Stack>
      </section>
    );
  // The issues being worked on first (spec 015), then those waiting for a mission, then the others.
  return (
    <Stack gap="md">
      {group('In progress', groups.inProgress)}
      {group('Queued', groups.queued)}
      {group('Open', groups.open)}
    </Stack>
  );
};

/** The sheet's content; it mounts with the sheet, so every opening starts collapsed. */
const PlanetList = ({
  client,
  overview,
  planets,
  onStarted,
}: Omit<PlanetsSheetProps, 'open' | 'onClose' | 'planets' | 'planetsError'> & {
  readonly planets: ReadonlyArray<string>;
}) => {
  const queryClient = useQueryClient();
  const issues = useQueries({ queries: planets.map((planet) => issuesQuery(client, planet)) });
  const preflights = useQueries({
    queries: planets.map((planet) => preflightQuery(client, planet)),
  });
  const missions = useQuery(missionsQuery(client));
  const [expanded, setExpanded] = useState<string | undefined>(undefined);
  const [implementing, setImplementing] = useState<
    { readonly planet: string; readonly issue: IssueView } | undefined
  >(undefined);
  const [sending, setSending] = useState<
    { readonly planet: string; readonly issue: IssueView } | undefined
  >(undefined);
  const [creating, setCreating] = useState<string | undefined>(undefined);
  // Tied to its planet, so a close that finishes after the owner moved on says so only there.
  const [notice, setNotice] = useState<
    { readonly planet: string; readonly text: string } | undefined
  >(undefined);

  return (
    <>
      {planets.map((planet, index) => {
        const list = issues[index];
        return (
          <Disclosure
            key={planet}
            title={planet}
            detail={detailOf(planet, overview, list?.data, preflights[index]?.data, missions.data)}
            expanded={expanded === planet}
            onExpandedChange={(open) => {
              setExpanded(open ? planet : undefined);
              setNotice(undefined);
            }}
          >
            {/* Mounted only while open, so a collapsed planet forgets an open question. */}
            {expanded !== planet ? null : (
              <Stack gap="md">
                {/* Above the issues, so a long list never pushes New task out of reach. */}
                <Inline gap="sm">
                  <LinkButton size="sm" href={`/planets/${encodeURIComponent(planet)}`}>
                    Planet page
                  </LinkButton>
                  <Button size="sm" variant="secondary" onClick={() => setCreating(planet)}>
                    New task
                  </Button>
                </Inline>
                {notice?.planet !== planet ? null : (
                  <div role="status">
                    <Text size="sm">{notice.text}</Text>
                  </div>
                )}
                {list === undefined ? null : (
                  <IssueList
                    client={client}
                    planet={planet}
                    issues={list}
                    queued={
                      missions.data === undefined ? new Set() : queuedIssues(missions.data, planet)
                    }
                    onImplement={(issue) => setImplementing({ planet, issue })}
                    onSend={(issue) => {
                      setNotice(undefined);
                      setSending({ planet, issue });
                    }}
                    onClosed={(number) => {
                      setNotice({ planet, text: `#${number} closed.` });
                      void queryClient.invalidateQueries({ queryKey: issuesKey(planet) });
                    }}
                  />
                )}
              </Stack>
            )}
          </Disclosure>
        );
      })}
      <ImplementIssue
        client={client}
        planet={implementing?.planet ?? ''}
        issue={implementing?.issue}
        onClose={() => setImplementing(undefined)}
        onStarted={(created) => {
          const planet = implementing?.planet;
          setImplementing(undefined);
          if (planet === undefined) return;
          void queryClient.invalidateQueries({ queryKey: issuesKey(planet) });
          onStarted(planet, created);
        }}
      />
      <SendOnMission
        client={client}
        planet={sending?.planet ?? ''}
        issue={sending?.issue}
        onClose={() => setSending(undefined)}
        onSent={(mission) => {
          const planet = sending?.planet;
          setSending(undefined);
          if (planet === undefined) return;
          setNotice({
            planet,
            text: `#${mission.issue.number} is on a mission: ${mission.state}.`,
          });
        }}
      />
      <NewTask
        client={client}
        planet={creating ?? ''}
        open={creating !== undefined}
        onClose={() => setCreating(undefined)}
        onCreated={(created) => {
          const planet = creating;
          setCreating(undefined);
          if (planet !== undefined) onStarted(planet, created);
        }}
      />
    </>
  );
};

/** The other repositories with Register each; mounted only while open, so it reads them then. */
const OtherRepositoryList = ({ client }: { readonly client: CommsClient }) => {
  const queryClient = useQueryClient();
  const others = useQuery(otherRepositoriesQuery(client));
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const register = useMutation({
    mutationFn: (name: string) => client.registerPlanet(name),
    onMutate: () => setFailure(undefined),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: planetsKey }),
        queryClient.invalidateQueries({ queryKey: otherRepositoriesKey }),
      ]),
    onError: (error) => setFailure(error.message),
  });
  if (others.error !== null) return <Alert>{others.error.message}</Alert>;
  if (others.data === undefined) return <Text tone="muted">Loading the repositories…</Text>;
  if (others.data.length === 0) return <Text tone="muted">No other repositories.</Text>;
  return (
    <Stack gap="xs">
      {failure === undefined ? null : <Alert>{failure}</Alert>}
      {others.data.map((name) => (
        <ItemRow
          key={name}
          actions={
            <Button
              size="sm"
              variant="secondary"
              aria-label={`Register ${name}`}
              disabled={register.isPending}
              onClick={() => register.mutate(name)}
            >
              Register
            </Button>
          }
        >
          <Text>{name}</Text>
        </ItemRow>
      ))}
    </Stack>
  );
};

/**
 * The repositories below the root that are not planets (spec 034), collapsed: the server reads
 * every folder below the root for them, so they are read only once the owner opens them.
 */
const OtherRepositories = ({ client }: { readonly client: CommsClient }) => {
  const [expanded, setExpanded] = useState(false);
  return (
    <section aria-label="Other repositories">
      <Disclosure
        title="Other repositories"
        detail="Not registered as planets"
        expanded={expanded}
        onExpandedChange={setExpanded}
      >
        {expanded ? <OtherRepositoryList client={client} /> : null}
      </Disclosure>
    </section>
  );
};

/**
 * Every planet, sliding in from the side, after a link to the activity timeline. A planet opens in place to a
 * button to its page first, easy to find on a phone, then its open issues with Implement, Send on a mission and New
 * task. This device's notifications sit at the bottom.
 */
export const PlanetsSheet = ({
  open,
  onClose,
  planets,
  planetsError,
  ...props
}: PlanetsSheetProps) => (
  <Sheet
    open={open}
    side="end"
    label="Planets"
    bodyLabel="Planet list"
    onClose={onClose}
    header={
      <SheetHeader title="Planets">
        <IconButton icon="close" label="Close" onClick={onClose} />
      </SheetHeader>
    }
  >
    <Stack gap="md">
      <Link href="/activity">Activity</Link>
      <div>
        {planetsError !== undefined ? (
          <Alert>{planetsError}</Alert>
        ) : planets === undefined ? (
          <Text tone="muted">Loading the planets…</Text>
        ) : (
          <PlanetList planets={planets} {...props} />
        )}
      </div>
      <OtherRepositories client={props.client} />
      <NotificationsRow client={props.client} />
    </Stack>
  </Sheet>
);
