import {
  Alert,
  AppBar,
  Badge,
  Button,
  IconButton,
  Inline,
  ItemRow,
  Link,
  List,
  Page,
  SectionHeader,
  Sheet,
  SheetHeader,
  Stack,
  Tag,
  Text,
} from '@smotastic/pocket-design';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { CommsClient, MissionView } from './comms-client.js';
import { missionsKey, missionsQuery } from './comms-queries.js';
import { useNow } from './live.js';
import { ago, since } from './since.js';
import { AutopilotSection } from './AutopilotSection.js';
import { STATE_NAMES } from './mission-states.js';

export { STATE_NAMES } from './mission-states.js';

/** What each release outcome is called on the screen (issue 144). */
const RELEASE_OUTCOME_NAMES: Readonly<
  Record<NonNullable<MissionView['releases']>[number]['outcome'], string>
> = {
  deployed: 'deployed',
  released: 'released',
  'not-started': 'not started',
  'rolled-back': 'rolled back',
  down: 'down',
  'deploy-lost': 'deploy lost',
  failed: 'failed',
};

/** The versions it shipped, with how each ended when that is known (issue 144). */
export const shippedVersions = (mission: MissionView): string | undefined => {
  if (mission.releases !== undefined && mission.releases.length > 0) {
    // One deployed release says no more than the Deployed state does.
    return mission.releases.every((release) => release.outcome === 'deployed')
      ? mission.releases.map((release) => release.tag).join(', ')
      : mission.releases
          .map((release) => `${release.tag} ${RELEASE_OUTCOME_NAMES[release.outcome]}`)
          .join(', ');
  }
  return mission.versions === undefined || mission.versions.length === 0
    ? undefined
    : mission.versions.join(', ');
};

/** The versions it shipped, the issue a failure opened, and what it ships with. */
const DeployFacts = ({ mission }: { readonly mission: MissionView }) => (
  <>
    {shippedVersions(mission) === undefined ? null : (
      <Text size="sm">{shippedVersions(mission)}</Text>
    )}
    {mission.fixIssue === undefined ? null : (
      <Text size="sm">{`Fix issue #${mission.fixIssue}; the planet is paused until it is closed.`}</Text>
    )}
    {mission.output === undefined || mission.output === '' ? null : (
      <Text size="sm" tone="muted">
        {mission.output}
      </Text>
    )}
  </>
);

const laneName = (mission: MissionView) => (mission.lane === 'hop' ? 'Hop' : 'Full flight');

/** The mark of a mission Autopilot sent (spec 038). */
const AutopilotTag = ({ mission }: { readonly mission: MissionView }) =>
  mission.autopilot === true ? <Tag>Autopilot</Tag> : null;

/** How long a finished mission ran, in minutes or hours. */
export const ranFor = (mission: MissionView): string | undefined => {
  if (mission.startedAt === undefined || mission.finishedAt === undefined) return undefined;
  const minutes = Math.max(1, Math.round((mission.finishedAt - mission.startedAt) / 60_000));
  return minutes < 60 ? `ran ${minutes} min` : `ran ${(minutes / 60).toFixed(1)} h`;
};

const IssueLink = ({ mission }: { readonly mission: MissionView }) => (
  <Link emphasis="strong" external href={mission.issue.url}>
    {`${mission.planet} #${mission.issue.number} ${mission.issue.title}`}
  </Link>
);

/** A button that runs `action`, shows a failure, and reads Mission Control again. */
const Action = ({
  label,
  variant,
  action,
}: {
  readonly label: string;
  readonly variant: 'secondary' | 'danger';
  readonly action: () => Promise<void>;
}) => {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  return (
    <Stack gap="xs">
      <Button
        size="sm"
        variant={variant}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setFailure(undefined);
          action()
            .then(() => queryClient.invalidateQueries({ queryKey: missionsKey }))
            .catch((error: unknown) =>
              setFailure(error instanceof Error ? error.message : `${label} failed.`),
            )
            .finally(() => setBusy(false));
        }}
      >
        {label}
      </Button>
      {failure === undefined ? null : <Alert>{failure}</Alert>}
    </Stack>
  );
};

/** The states and marks that ask the owner to act (issue 156). */
export const needsOwner = (mission: MissionView): boolean =>
  mission.state === 'waiting' ||
  mission.state === 'awaiting-deploy' ||
  mission.state === 'down' ||
  mission.state === 'deploy-lost' ||
  // A rolled-back mission whose fix issue keeps the planet paused.
  (mission.state === 'rolled-back' && mission.fixIssue !== undefined);

/** The state of a row: its name, and the versions of a deployed mission. */
const rowState = (mission: MissionView): string => {
  const versions = mission.state === 'deployed' ? shippedVersions(mission) : undefined;
  return versions === undefined
    ? STATE_NAMES[mission.state]
    : `${STATE_NAMES[mission.state]} ${versions}`;
};

/** When a row's mission last moved: finished, started or sent. */
const rowTime = (mission: MissionView): number =>
  mission.finishedAt ?? mission.startedAt ?? mission.sentAt;

/** One mission in one row; a tap opens its sheet (issue 156). */
const MissionRow = ({
  mission,
  now,
  onOpen,
}: {
  readonly mission: MissionView;
  readonly now: number;
  readonly onOpen: () => void;
}) => (
  <ItemRow onClick={onOpen}>
    <Inline gap="xs" wrap={false}>
      {needsOwner(mission) ? <Badge tone="danger">Needs you</Badge> : null}
      {mission.isNew === true ? <Badge tone="neutral">New</Badge> : null}
      <Text
        as="span"
        truncate
      >{`${mission.planet} #${mission.issue.number} ${mission.issue.title}`}</Text>
      <Text as="span" size="sm" truncate>
        {rowState(mission)}
      </Text>
      <AutopilotTag mission={mission} />
      <Text as="span" size="sm" tone="muted">
        {since(rowTime(mission), now)}
      </Text>
    </Inline>
  </ItemRow>
);

/** Everything about one mission, with its actions (issue 156: moved here from the rows). */
const MissionSheet = ({
  client,
  mission,
  running,
  now,
  onClose,
}: {
  readonly client: CommsClient;
  readonly mission: MissionView;
  /** It is the running mission, which Abort stops. */
  readonly running: boolean;
  readonly now: number;
  readonly onClose: () => void;
}) => (
  <Sheet
    open
    label={`${mission.planet} #${mission.issue.number}`}
    bodyLabel="Mission"
    onClose={onClose}
    header={
      <SheetHeader
        title={`${mission.planet} #${mission.issue.number}`}
        subtitle={mission.issue.title}
      >
        <IconButton icon="close" label="Close" onClick={onClose} />
      </SheetHeader>
    }
  >
    <Stack gap="sm">
      <IssueLink mission={mission} />
      <Inline gap="xs">
        {needsOwner(mission) ? <Badge tone="danger">Needs you</Badge> : null}
        <Tag>{STATE_NAMES[mission.state]}</Tag>
        <Tag>{laneName(mission)}</Tag>
        <AutopilotTag mission={mission} />
      </Inline>
      <Inline gap="xs">
        {mission.agent === undefined ? null : (
          <Link href={`/agents/${encodeURIComponent(mission.agent)}`}>Open its agent</Link>
        )}
        {mission.pullRequest === undefined ? null : (
          <Link external href={mission.pullRequest.url}>
            {`Pull request #${mission.pullRequest.number}`}
          </Link>
        )}
      </Inline>
      <Text size="sm" tone="muted">
        {[
          `sent ${ago(mission.sentAt, now)}`,
          ranFor(mission),
          mission.finishedAt === undefined ? undefined : `finished ${ago(mission.finishedAt, now)}`,
        ]
          .filter((part) => part !== undefined)
          .join(' · ')}
      </Text>
      {mission.outcome === undefined ? null : <Text size="sm">{mission.outcome}</Text>}
      {mission.reason === undefined ? null : <Text size="sm">{mission.reason}</Text>}
      <DeployFacts mission={mission} />
      <Inline gap="xs">
        {mission.state === 'queued' ? (
          <Action
            label="Remove"
            variant="secondary"
            action={() => client.removeMission(mission.id)}
          />
        ) : null}
        {mission.state === 'lost' ? (
          <Action
            label="Resume"
            variant="secondary"
            action={() => client.resumeMission(mission.id)}
          />
        ) : null}
        {running && mission.state !== 'releasing' && mission.state !== 'deploying' ? (
          <Action label="Abort" variant="danger" action={() => client.abortMission(mission.id)} />
        ) : null}
        {mission.state === 'awaiting-deploy' && mission.deployWith === undefined ? (
          <Action
            label="Deploy"
            variant="secondary"
            action={() => client.deployMission(mission.id)}
          />
        ) : null}
      </Inline>
    </Stack>
  </Sheet>
);

/** How many missions of the log show before Show all (issue 156). */
const LOG_SHOWN = 10;

/**
 * Mission Control (spec 035): one row per mission (issue 156) for the running mission, the mission
 * queue and the mission log, and Autopilot (spec 038) in one line. A tap opens a sheet with the
 * mission's details and its actions: Abort, Resume, Remove and Deploy. Opening the screen marks
 * the log seen; the marks stay on this screen until it reads the missions again.
 */
export const MissionControl = ({
  client,
  onBack,
}: {
  readonly client: CommsClient;
  readonly onBack: () => void;
}) => {
  const missions = useQuery(missionsQuery(client));
  const now = useNow();
  const marked = useRef(false);
  const [openId, setOpenId] = useState<string | undefined>(undefined);
  const [showAll, setShowAll] = useState(false);
  const data = missions.data;
  useEffect(() => {
    if (data === undefined || marked.current) return;
    marked.current = true;
    if (data.newCount > 0) void client.missionsSeen().catch(() => undefined);
  }, [client, data]);

  // Found again on every read, so the sheet follows the mission as its state changes.
  const open =
    data === undefined || openId === undefined
      ? undefined
      : [...(data.running === undefined ? [] : [data.running]), ...data.queue, ...data.log].find(
          (mission) => mission.id === openId,
        );
  const shownLog = data === undefined ? [] : showAll ? data.log : data.log.slice(0, LOG_SHOWN);
  const newInLog =
    data === undefined ? 0 : data.log.filter((mission) => mission.isNew === true).length;

  return (
    <>
      <AppBar
        start={<IconButton icon="back" label="Back to all agents" onClick={onBack} />}
        title="Mission Control"
      />
      <Page>
        <Stack gap="md">
          {missions.error === null ? null : <Alert>{missions.error.message}</Alert>}
          {missions.isPending ? <Text tone="muted">Reading the missions…</Text> : null}
          {data === undefined ? null : (
            <>
              <section aria-label="Running mission">
                <Stack gap="xs">
                  <SectionHeader title="Running" />
                  {data.running === undefined ? (
                    <Text tone="muted">No mission is running.</Text>
                  ) : (
                    <List aria-label="Running">
                      <MissionRow
                        mission={data.running}
                        now={now}
                        onOpen={() => setOpenId(data.running?.id)}
                      />
                    </List>
                  )}
                </Stack>
              </section>
              <Stack gap="xs">
                <SectionHeader title="Queue" count={data.queue.length} />
                {data.queue.length === 0 ? (
                  <Text tone="muted">No mission waits.</Text>
                ) : (
                  <List aria-label="Mission queue">
                    {data.queue.map((mission) => (
                      <MissionRow
                        key={mission.id}
                        mission={mission}
                        now={now}
                        onOpen={() => setOpenId(mission.id)}
                      />
                    ))}
                  </List>
                )}
              </Stack>
            </>
          )}
          <AutopilotSection client={client} />
          {data === undefined ? null : (
            <Stack gap="xs">
              <Inline gap="xs">
                <SectionHeader title="Log" count={data.log.length} />
                {newInLog === 0 ? null : <Badge tone="neutral">{`${newInLog} new`}</Badge>}
              </Inline>
              {data.log.length === 0 ? (
                <Text tone="muted">No mission has finished yet.</Text>
              ) : (
                <List aria-label="Mission log">
                  {shownLog.map((mission) => (
                    <MissionRow
                      key={mission.id}
                      mission={mission}
                      now={now}
                      onOpen={() => setOpenId(mission.id)}
                    />
                  ))}
                </List>
              )}
              {showAll || data.log.length <= LOG_SHOWN ? null : (
                <Inline gap="xs">
                  <Button size="sm" variant="secondary" onClick={() => setShowAll(true)}>
                    Show all
                  </Button>
                </Inline>
              )}
            </Stack>
          )}
        </Stack>
      </Page>
      {open === undefined ? null : (
        <MissionSheet
          client={client}
          mission={open}
          running={open.id === data?.running?.id}
          now={now}
          onClose={() => setOpenId(undefined)}
        />
      )}
    </>
  );
};
