import {
  Alert,
  AppBar,
  Badge,
  Button,
  Card,
  IconButton,
  IconLinkButton,
  Inline,
  Link,
  LinkButton,
  List,
  ListRow,
  type ListRowTone,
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
import type { CommsClient, MissionView, ModelChoiceView } from './comms-client.js';
import { autopilotQuery, missionsKey, missionsQuery, modelSettingsQuery } from './comms-queries.js';
import { defaultLabel, modelLabel, ModelPicker } from './ModelPicker.js';
import { useNow } from './live.js';
import { ago, since } from './since.js';
import { AutopilotChip } from './AutopilotChip.js';
import { shipsWithAnother, STATE_NAMES, stateName } from './mission-states.js';

export { STATE_NAMES } from './mission-states.js';

/**
 * Whether the owner may still change the mission's model (spec 072): it waits in the mission queue
 * for its agent. An owner's Deploy in the mission queue started before, and starts no agent.
 */
const takesModel = (mission: MissionView): boolean =>
  mission.state === 'queued' && mission.startedAt === undefined;

/**
 * The mission's model in words (spec 072): its model's label, or for a mission that still takes
 * one the missions default it stands for. Undefined when there is nothing to say.
 */
export const modelWords = (
  mission: MissionView,
  choice: ModelChoiceView | undefined,
): string | undefined => {
  if (mission.model !== undefined) return modelLabel(choice, mission.model);
  return takesModel(mission) ? defaultLabel(choice) : undefined;
};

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
      <Text size="sm">
        {mission.pausing === true
          ? `Fix issue #${mission.fixIssue}; the planet is paused until it is closed.`
          : `Fix issue #${mission.fixIssue}.`}
      </Text>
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
  readonly variant: 'primary' | 'secondary' | 'danger';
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

/**
 * The states and marks that ask the owner to act (issue 156): a deploy failure only while the
 * server says it pauses its planet (issue 162), a merged mission only when its own Deploy waits.
 */
export const needsOwner = (mission: MissionView): boolean =>
  mission.state === 'waiting' ||
  (mission.state === 'awaiting-deploy' && !shipsWithAnother(mission)) ||
  mission.pausing === true;

/** The tone of a row's dot and of its state. */
const STATE_TONES: Readonly<Record<MissionView['state'], ListRowTone>> = {
  queued: 'muted',
  working: 'accent',
  waiting: 'warning',
  'pull-request': 'accent',
  lost: 'warning',
  merged: 'accent',
  failed: 'danger',
  aborted: 'muted',
  held: 'warning',
  releasing: 'accent',
  deploying: 'accent',
  deployed: 'success',
  'rolled-back': 'danger',
  'not-deployed': 'accent',
  'nothing-to-release': 'accent',
  'awaiting-deploy': 'warning',
  'deploy-lost': 'danger',
  down: 'danger',
  released: 'accent',
};

/** The tone of a mission's dot and state. */
export const stateTone = (mission: MissionView): ListRowTone =>
  shipsWithAnother(mission) ? 'accent' : STATE_TONES[mission.state];

/** The states of a mission that runs, whose dot pulses. */
export const RUNNING_STATES: ReadonlySet<MissionView['state']> = new Set([
  'working',
  'pull-request',
  'releasing',
  'deploying',
]);

/** The planet without its `pocket-` and the issue's number, such as "comms #152". */
const shortName = (mission: MissionView): string =>
  `${mission.planet.replace(/^pocket-/u, '')} #${mission.issue.number}`;

/** The state of a row in words: its name, and the versions of a deployed mission. */
export const rowState = (mission: MissionView): string => {
  const versions = mission.state === 'deployed' ? shippedVersions(mission) : undefined;
  const name = stateName(mission).toLowerCase();
  return versions === undefined ? name : `${name} ${versions}`;
};

/** When a row's mission last moved: finished, started or sent. */
const rowTime = (mission: MissionView): number =>
  mission.finishedAt ?? mission.startedAt ?? mission.sentAt;

/** One mission in one two-line row; a tap opens its sheet. */
const MissionRow = ({
  mission,
  model,
  now,
  onOpen,
}: {
  readonly mission: MissionView;
  /** Its model in words (spec 072). */
  readonly model: string | undefined;
  readonly now: number;
  readonly onOpen: () => void;
}) => (
  <ListRow
    status={{ tone: stateTone(mission), pulse: RUNNING_STATES.has(mission.state) }}
    title={mission.issue.title}
    trailing={since(rowTime(mission), now)}
    meta={[
      { text: shortName(mission) },
      { text: rowState(mission), tone: stateTone(mission) },
      ...(model === undefined ? [] : [{ text: model }]),
      ...(mission.isNew === true ? [{ text: 'new', tone: 'accent' as const }] : []),
    ]}
    tag={mission.autopilot === true ? <Tag>autopilot</Tag> : undefined}
    onClick={onOpen}
  />
);

/** Until when a pausing mission's planet stays paused: its open fix issue, if it has one. */
const pausedUntil = (mission: MissionView): string =>
  mission.fixIssue === undefined
    ? 'the planet is paused.'
    : `the planet is paused until fix issue #${mission.fixIssue} is closed.`;

/** Which Deploy ships a mission that has none of its own, in words. */
const shipsWithWords = (mission: MissionView, missions: readonly MissionView[]): string => {
  const lead = missions.find((each) => each.id === mission.deployWith);
  const other = lead === undefined ? 'another mission' : shortName(lead);
  return `It ships with the Deploy of ${other}. You do not need to do anything.`;
};

/** One sentence on why a mission waits for the owner. */
const whyItWaits = (mission: MissionView): string => {
  // The tags alone: the state already says how the release ended.
  const tags = mission.releases?.map((each) => each.tag) ?? mission.versions ?? [];
  const release = tags.length === 0 ? 'its release' : tags.join(', ');
  switch (mission.state) {
    case 'waiting':
      return 'Its agent asks you questions; the queue waits.';
    case 'awaiting-deploy':
      return mission.reason === undefined
        ? 'A breaking change or migration waits for your Deploy.'
        : `${mission.reason} It waits for your Deploy.`;
    case 'down':
      return `The deploy of ${release} is down; ${pausedUntil(mission)}`;
    case 'deploy-lost':
      return `The deploy of ${release} was lost; ${pausedUntil(mission)}`;
    default:
      return `${STATE_NAMES[mission.state]}; ${pausedUntil(mission)}`;
  }
};

/**
 * Why a release or deploy failed, in the deploy script's own words: the last two lines of its
 * output, which end with what it did about the failure. Undefined without such output.
 */
const failureCause = (mission: MissionView): string | undefined => {
  if (mission.pausing !== true || mission.output === undefined) return undefined;
  const lines = mission.output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('{'));
  return lines.length === 0 ? undefined : lines.slice(-2).join(' ');
};

/** A mission's model in words on its card (spec 072). */
const ModelWords = ({ model }: { readonly model: string | undefined }) =>
  model === undefined ? null : (
    <Text as="span" size="sm" tone="muted">
      {model}
    </Text>
  );

/**
 * The model of a mission that waits for its agent (spec 072): a new choice is saved at once; a
 * failed save says why, and the select shows the saved model again.
 */
const MissionModel = ({
  client,
  mission,
}: {
  readonly client: CommsClient;
  readonly mission: MissionView;
}) => {
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  return (
    <Stack gap="xs">
      <ModelPicker
        client={client}
        kind="missions"
        value={chosen ?? mission.model ?? ''}
        // One save at a time, so an earlier answer never shows over a later choice.
        disabled={chosen !== undefined}
        onChange={(model) => {
          setChosen(model);
          setFailure(undefined);
          client
            .changeMissionModel(mission.id, model)
            .then(() => queryClient.invalidateQueries({ queryKey: missionsKey }))
            .catch((error: unknown) =>
              setFailure(error instanceof Error ? error.message : 'The model was not saved.'),
            )
            .finally(() => setChosen(undefined));
        }}
      />
      {failure === undefined ? null : <Alert>{failure}</Alert>}
    </Stack>
  );
};

/**
 * A queued mission's place in the mission queue, with the moves by one place. Both buttons wait
 * for the queue to be read again, so the next move starts from the order the server has.
 */
const QueuePlace = ({
  client,
  mission,
  queue,
}: {
  readonly client: CommsClient;
  readonly mission: MissionView;
  readonly queue: readonly MissionView[];
}) => {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const ids = queue.map((each) => each.id);
  const place = ids.indexOf(mission.id);
  if (place === -1 || ids.length < 2) return null;
  const moveTo = (target: number) => {
    const order = ids.filter((id) => id !== mission.id);
    order.splice(target, 0, mission.id);
    setBusy(true);
    setFailure(undefined);
    client
      .reorderMissions(order)
      .catch((error: unknown) =>
        setFailure(error instanceof Error ? error.message : 'The mission was not moved.'),
      )
      .then(() => queryClient.invalidateQueries({ queryKey: missionsKey }))
      .finally(() => setBusy(false));
  };
  return (
    <Stack gap="xs">
      <Text size="sm">{`Place ${place + 1} of ${ids.length} in the mission queue`}</Text>
      <Inline gap="xs">
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || place === 0}
          onClick={() => moveTo(place - 1)}
        >
          Move up
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || place === ids.length - 1}
          onClick={() => moveTo(place + 1)}
        >
          Move down
        </Button>
      </Inline>
      {failure === undefined ? null : <Alert>{failure}</Alert>}
    </Stack>
  );
};

/** A mission that needs the owner: why it waits, its main action and Details. */
const NeedsYouCard = ({
  client,
  mission,
  model,
  now,
  onOpen,
}: {
  readonly client: CommsClient;
  readonly mission: MissionView;
  /** Its model in words (spec 072). */
  readonly model: string | undefined;
  readonly now: number;
  readonly onOpen: () => void;
}) => (
  <Card>
    <Stack gap="xs">
      <Inline gap="xs">
        <Text as="span" size="sm" tone="muted">
          {shortName(mission)}
        </Text>
        <AutopilotTag mission={mission} />
        <Text as="span" size="sm" tone="muted">
          {since(rowTime(mission), now)}
        </Text>
        <ModelWords model={model} />
      </Inline>
      <Text>{mission.issue.title}</Text>
      <Text size="sm" tone="muted">
        {whyItWaits(mission)}
      </Text>
      {failureCause(mission) === undefined ? null : <Text size="sm">{failureCause(mission)}</Text>}
      <Inline gap="xs">
        {mission.state === 'awaiting-deploy' && !shipsWithAnother(mission) ? (
          <Action
            label="Deploy"
            variant="primary"
            action={() => client.deployMission(mission.id)}
          />
        ) : null}
        {mission.ciRun === undefined ? null : (
          <LinkButton size="sm" variant="secondary" external href={mission.ciRun}>
            Master CI run
          </LinkButton>
        )}
        {mission.pausing === true ? (
          <Action
            label="Resume"
            variant="primary"
            action={() => client.resumePlanet(mission.planet)}
          />
        ) : null}
        {mission.state === 'waiting' && mission.agent !== undefined ? (
          <LinkButton size="sm" href={`/agents/${encodeURIComponent(mission.agent)}`}>
            Answer
          </LinkButton>
        ) : null}
        <Button size="sm" variant="secondary" onClick={onOpen}>
          Details
        </Button>
      </Inline>
    </Stack>
  </Card>
);

/** The running mission: where it is, its step and how long it has run. */
const RunningCard = ({
  mission,
  model,
  now,
  onOpen,
}: {
  readonly mission: MissionView;
  /** Its model in words (spec 072). */
  readonly model: string | undefined;
  readonly now: number;
  readonly onOpen: () => void;
}) => (
  <Card>
    <Stack gap="xs">
      <Inline gap="xs">
        <Text as="span" size="sm" tone="muted">
          {shortName(mission)}
        </Text>
        <AutopilotTag mission={mission} />
        <Text as="span" size="sm" tone="muted">
          {since(mission.startedAt ?? mission.sentAt, now)}
        </Text>
        <ModelWords model={model} />
      </Inline>
      <Text>{mission.issue.title}</Text>
      <Inline gap="xs">
        <Badge
          tone={stateTone(mission)}
          indicator={RUNNING_STATES.has(mission.state) ? 'pulse' : 'dot'}
        >
          {stateName(mission)}
        </Badge>
        <Button size="sm" variant="secondary" onClick={onOpen}>
          Details
        </Button>
      </Inline>
    </Stack>
  </Card>
);

/** Everything about one mission, with its actions (issue 156: moved here from the rows). */
const MissionSheet = ({
  client,
  mission,
  missions,
  model,
  queue,
  running,
  now,
  onClose,
}: {
  readonly client: CommsClient;
  readonly mission: MissionView;
  /** Every mission, to name the one it ships with. */
  readonly missions: readonly MissionView[];
  /** Its model in words (spec 072). */
  readonly model: string | undefined;
  /** The mission queue, in which a queued mission can move. */
  readonly queue: readonly MissionView[];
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
        <Tag>{stateName(mission)}</Tag>
        <Tag>{laneName(mission)}</Tag>
        {model === undefined ? null : <Tag>{model}</Tag>}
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
        {mission.ciRun === undefined ? null : (
          <Link external href={mission.ciRun}>
            Master CI run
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
      {shipsWithAnother(mission) ? (
        <Text size="sm">{shipsWithWords(mission, missions)}</Text>
      ) : null}
      <DeployFacts mission={mission} />
      <QueuePlace key={`place-${mission.id}`} client={client} mission={mission} queue={queue} />
      {takesModel(mission) ? (
        <MissionModel key={mission.id} client={client} mission={mission} />
      ) : null}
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
        {mission.pausing === true ? (
          <Action
            label="Resume"
            variant="secondary"
            action={() => client.resumePlanet(mission.planet)}
          />
        ) : null}
        {running && mission.state !== 'releasing' && mission.state !== 'deploying' ? (
          <Action label="Abort" variant="danger" action={() => client.abortMission(mission.id)} />
        ) : null}
        {mission.state === 'awaiting-deploy' && !shipsWithAnother(mission) ? (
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

/** Whether `at` falls on the same day as `now`, in the owner's time zone. */
const sameDay = (at: number, now: number): boolean =>
  new Date(at).toDateString() === new Date(now).toDateString();

/**
 * Mission Control, ordered by what needs the owner: Needs you, Now, then today's log. Opening it
 * marks the log seen; the marks stay on this screen until it reads the missions again.
 */
export const MissionControl = ({
  client,
  onBack,
  openId,
  onOpen,
}: {
  readonly client: CommsClient;
  readonly onBack: () => void;
  /** The mission whose Details sheet is open, from the address (spec 069). */
  readonly openId: string | undefined;
  /** Opens a mission's Details sheet, or closes it with undefined. */
  readonly onOpen: (id: string | undefined) => void;
}) => {
  const missions = useQuery(missionsQuery(client));
  const autopilot = useQuery(autopilotQuery(client));
  const models = useQuery(modelSettingsQuery(client));
  const words = (mission: MissionView) => modelWords(mission, models.data?.missions);
  const now = useNow();
  const marked = useRef(false);
  const [wholeLog, setWholeLog] = useState(false);
  const data = missions.data;
  useEffect(() => {
    if (data === undefined || marked.current) return;
    marked.current = true;
    if (data.newCount > 0) void client.missionsSeen().catch(() => undefined);
  }, [client, data]);

  const all =
    data === undefined
      ? []
      : [...(data.running === undefined ? [] : [data.running]), ...data.queue, ...data.log];
  // Found again on every read, so the sheet follows the mission as its state changes.
  const open = openId === undefined ? undefined : all.find((mission) => mission.id === openId);
  const waiting = all.filter(needsOwner);
  const log = data === undefined ? [] : data.log.filter((mission) => !needsOwner(mission));
  const today = log.filter((mission) => sameDay(rowTime(mission), now));
  const shownLog = wholeLog ? log : today;
  const nextStart =
    autopilot.data === undefined || !autopilot.data.settings.enabled
      ? undefined
      : autopilot.data.open
        ? `Autopilot runs until ${autopilot.data.settings.end}.`
        : `Autopilot starts at ${autopilot.data.settings.start}.`;

  return (
    <>
      <AppBar
        start={<IconButton icon="back" label="Back to all agents" onClick={onBack} />}
        title="Mission Control"
        end={
          <Inline gap="xs">
            <IconLinkButton icon="book" label="Logbook" href="/logbook" />
            <AutopilotChip client={client} />
          </Inline>
        }
      />
      <Page>
        <Stack gap="md">
          {missions.error === null ? null : <Alert>{missions.error.message}</Alert>}
          {autopilot.error === null ? null : <Alert>{autopilot.error.message}</Alert>}
          {missions.isPending ? <Text tone="muted">Reading the missions…</Text> : null}
          {data === undefined ? null : (
            <>
              <section aria-label="Needs you">
                <Stack gap="xs">
                  <SectionHeader title="Needs you" count={waiting.length} />
                  {waiting.length === 0 ? (
                    <Text tone="muted">Nothing waits for you.</Text>
                  ) : (
                    waiting.map((mission) => (
                      <NeedsYouCard
                        key={mission.id}
                        client={client}
                        mission={mission}
                        model={words(mission)}
                        now={now}
                        onOpen={() => onOpen(mission.id)}
                      />
                    ))
                  )}
                </Stack>
              </section>
              <section aria-label="Now">
                <Stack gap="xs">
                  <SectionHeader title="Now" />
                  {data.running === undefined ? (
                    <Text tone="muted">
                      {nextStart === undefined
                        ? 'No mission runs.'
                        : `No mission runs. ${nextStart}`}
                    </Text>
                  ) : (
                    <RunningCard
                      mission={data.running}
                      model={words(data.running)}
                      now={now}
                      onOpen={() => onOpen(data.running?.id)}
                    />
                  )}
                  {data.queue.length === 0 ? null : (
                    <List aria-label="Mission queue">
                      {data.queue.map((mission) => (
                        <MissionRow
                          key={mission.id}
                          mission={mission}
                          model={words(mission)}
                          now={now}
                          onOpen={() => onOpen(mission.id)}
                        />
                      ))}
                    </List>
                  )}
                </Stack>
              </section>
              <section aria-label="Today">
                <Stack gap="xs">
                  <SectionHeader title={wholeLog ? 'Log' : 'Today'} count={shownLog.length} />
                  {shownLog.length === 0 ? (
                    <Text tone="muted">
                      {wholeLog ? 'No mission has finished yet.' : 'Nothing finished today.'}
                    </Text>
                  ) : (
                    <List aria-label="Mission log">
                      {shownLog.map((mission) => (
                        <MissionRow
                          key={mission.id}
                          mission={mission}
                          model={words(mission)}
                          now={now}
                          onOpen={() => onOpen(mission.id)}
                        />
                      ))}
                    </List>
                  )}
                  {wholeLog || log.length === today.length ? null : (
                    <Inline gap="xs">
                      <Button size="sm" variant="secondary" onClick={() => setWholeLog(true)}>
                        Show the whole log
                      </Button>
                    </Inline>
                  )}
                </Stack>
              </section>
            </>
          )}
        </Stack>
      </Page>
      {open === undefined ? null : (
        <MissionSheet
          client={client}
          mission={open}
          missions={all}
          model={words(open)}
          queue={data?.queue ?? []}
          running={open.id === data?.running?.id}
          now={now}
          onClose={() => onOpen(undefined)}
        />
      )}
    </>
  );
};
