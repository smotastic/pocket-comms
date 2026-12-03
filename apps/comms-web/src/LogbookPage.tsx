import {
  Alert,
  AppBar,
  Button,
  ChipGroup,
  IconButton,
  Inline,
  List,
  ListItem,
  LiveIndicator,
  Page,
  Select,
  Stack,
  Text,
} from '@smotastic/pocket-design';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { BrainstormAction } from './Brainstorm.js';
import type { CommsClient, LogbookEntryView, LogbookKindView } from './comms-client.js';
import { logbookQuery, planetsQuery } from './comms-queries.js';
import { useLogbookLive, useNow } from './live.js';
import { since } from './since.js';

/** What each kind is called on the screen, in the order of the filter. */
export const KIND_NAMES: Readonly<Record<LogbookKindView, string>> = {
  planets: 'Planets',
  preflight: 'Preflight',
  missions: 'Missions',
  autopilot: 'Autopilot',
  agents: 'Agents',
};

const KINDS = Object.keys(KIND_NAMES).filter((kind): kind is LogbookKindView => kind in KIND_NAMES);

const ALL = 'all';

export interface LogbookFilter {
  readonly planet?: string | undefined;
  readonly kind?: LogbookKindView | undefined;
}

export interface LogbookPageProps {
  readonly client: CommsClient;
  readonly filter: LogbookFilter;
  readonly onFilter: (filter: LogbookFilter) => void;
  readonly onBack: () => void;
}

/** One entry: what happened, then when, its kind and its planet. */
const LogbookItem = ({
  entry,
  now,
}: {
  readonly entry: LogbookEntryView;
  readonly now: number;
}) => (
  <ListItem>
    <Stack gap="xs">
      <Text>{entry.text}</Text>
      <Inline gap="sm">
        <Text size="sm" tone="muted">
          {since(entry.at, now)}
        </Text>
        <Text size="sm" tone="muted">
          {KIND_NAMES[entry.kind]}
        </Text>
        {entry.planet === undefined ? null : (
          <Text size="sm" tone="muted">
            {entry.planet}
          </Text>
        )}
      </Inline>
    </Stack>
  </ListItem>
);

/**
 * `/logbook`: the durable record of what happened, newest first, filtered by planet and kind.
 * Older entries load page by page; new ones show as they are written.
 */
export const LogbookPage = ({ client, filter, onFilter, onBack }: LogbookPageProps) => {
  const { live } = useLogbookLive(client);
  const logbook = useInfiniteQuery(logbookQuery(client, filter));
  const planets = useQuery(planetsQuery(client));
  const now = useNow();
  const pages = logbook.data?.pages;
  const entries = pages?.flatMap((page) => page.entries);
  const setUp = pages?.[0]?.setUp !== false;

  return (
    <>
      <AppBar
        start={<IconButton icon="back" label="Back" onClick={onBack} />}
        title="Logbook"
        subtitle={<LiveIndicator live={live} label={live ? 'Live' : 'Connecting…'} />}
        end={<BrainstormAction />}
      />
      <Page>
        <Stack gap="lg">
          <Select
            label="Planet"
            value={filter.planet ?? ALL}
            onChange={(planet) =>
              onFilter({ ...filter, planet: planet === ALL ? undefined : planet })
            }
          >
            <option value={ALL}>All planets</option>
            {(planets.data ?? []).map(({ name }) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
          <ChipGroup
            label="Kind"
            layout="row"
            selectionMode="single"
            items={[
              { id: ALL, label: 'All' },
              ...KINDS.map((kind) => ({ id: kind, label: KIND_NAMES[kind] })),
            ]}
            selected={filter.kind ?? ALL}
            onSelect={(kind) => onFilter({ ...filter, kind: KINDS.find((each) => each === kind) })}
          />
          {logbook.error === null ? null : <Alert>{logbook.error.message}</Alert>}
          {!setUp ? (
            <Text tone="muted">
              The logbook is not set up: the server has no database (COMMS_DATABASE_URL).
            </Text>
          ) : entries === undefined ? (
            logbook.isPending ? (
              <Text tone="muted">Loading the logbook…</Text>
            ) : null
          ) : (
            <List
              aria-label="Logbook"
              empty={<Text tone="muted">Nothing is in the logbook yet.</Text>}
            >
              {entries.map((entry) => (
                <LogbookItem key={entry.id} entry={entry} now={now} />
              ))}
            </List>
          )}
          {logbook.hasNextPage ? (
            <Button
              variant="secondary"
              pending={logbook.isFetchingNextPage}
              pendingLabel="Loading older entries"
              onClick={() => void logbook.fetchNextPage()}
            >
              Load older entries
            </Button>
          ) : null}
        </Stack>
      </Page>
    </>
  );
};
