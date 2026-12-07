import {
  Alert,
  AppBar,
  ChipGroup,
  Heading,
  IconButton,
  Link,
  List,
  ListRow,
  Markdown,
  Page,
  SearchField,
  SegmentedControl,
  Stack,
  TagList,
  Text,
  type ListRowMeta,
  type ListRowTone,
} from '@smotastic/pocket-design';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { BrainstormAction } from './Brainstorm.js';
import type {
  CommsClient,
  MemoryChangeView,
  MemoryTodoRowView,
  NoteSummaryView,
  NoteView,
} from './comms-client.js';
import {
  memoryChangesQuery,
  memoryCoreSettingsQuery,
  memoryTodosQuery,
  noteQuery,
  notesQuery,
} from './comms-queries.js';
import { useNow } from './live.js';
import { since } from './since.js';

// The memory core screen (spec 052): what changed recently, every to-do as one row per alert, and
// the notes, in three tabs; and one note at `/memory/notes/<id>`. It only reads.

export type MemoryTab = 'changes' | 'todos' | 'notes';
export type TodoFilter = 'open' | 'closed-by-itself' | 'done' | 'all';

/** The tab and the to-do filters, as the address holds them. */
export interface MemorySearch {
  readonly tab?: MemoryTab | undefined;
  readonly state?: TodoFilter | undefined;
  readonly planet?: string | undefined;
}

const TABS: ReadonlyArray<{
  readonly id: MemoryTab;
  readonly label: string;
  readonly icon: 'history' | 'circle-check' | 'book';
}> = [
  { id: 'changes', label: 'Changes', icon: 'history' },
  { id: 'todos', label: 'To-dos', icon: 'circle-check' },
  { id: 'notes', label: 'Notes', icon: 'book' },
];

const FILTERS: ReadonlyArray<{ readonly id: TodoFilter; readonly label: string }> = [
  { id: 'open', label: 'Open' },
  { id: 'closed-by-itself', label: 'Closed by itself' },
  { id: 'done', label: 'Done' },
  { id: 'all', label: 'All' },
];

const EMPTY: Readonly<Record<TodoFilter, string>> = {
  open: 'No open to-dos.',
  'closed-by-itself': 'No to-dos closed by themselves.',
  done: 'No done to-dos.',
  all: 'No to-dos.',
};

export const isMemoryTab = (value: unknown): value is MemoryTab =>
  TABS.some((tab) => tab.id === value);

export const isTodoFilter = (value: unknown): value is TodoFilter =>
  FILTERS.some((filter) => filter.id === value);

const ALL_PLANETS = '*';

/** No memory core is set: the owner sets one in Settings (spec 056). */
const NotConfigured = () => (
  <Text tone="muted">
    This instance has no memory core. <Link href="/settings">Set it in Settings</Link>.
  </Text>
);

/** The memory core cannot be reached: what the screen shows is the clone's (spec 056). */
const Unreachable = ({ client }: { readonly client: CommsClient }) => {
  // The status changes with every pull and push on the server, so it is read again on each visit.
  const settings = useQuery({ ...memoryCoreSettingsQuery(client), refetchOnMount: 'always' });
  const status = settings.data?.status;
  return status?.state === 'failing' ? (
    <Alert action={<Link href="/settings">Open Settings</Link>}>
      The memory core cannot be reached: {status.reason} This shows what Pocket Comms read last.
    </Alert>
  ) : null;
};

/** Says why a tab shows nothing: loading, an error, or no memory core. */
const Status = ({
  error,
  pending,
  configured,
  loading,
}: {
  readonly error: Error | null;
  readonly pending: boolean;
  readonly configured: boolean | undefined;
  readonly loading: string;
}) =>
  error !== null ? (
    <Alert>{error.message}</Alert>
  ) : configured === false ? (
    <NotConfigured />
  ) : pending ? (
    <Text tone="muted">{loading}</Text>
  ) : null;

// --- To-dos ---

const TONES: Readonly<Record<MemoryTodoRowView['state'], ListRowTone>> = {
  open: 'warning',
  'closed-by-itself': 'muted',
  done: 'success',
};

const todoMeta = (row: MemoryTodoRowView): ReadonlyArray<ListRowMeta> => [
  { text: row.source },
  { text: row.planet },
  ...(row.state === 'open'
    ? row.investigation === null
      ? []
      : [{ text: 'investigating', tone: 'accent' as const }]
    : row.state === 'closed-by-itself'
      ? [{ text: 'closed by itself', tone: 'warning' as const }]
      : [{ text: 'done', tone: 'success' as const }]),
  ...(row.firings > 1 ? [{ text: `fired ${row.firings}×`, tone: 'warning' as const }] : []),
];

const matches = (row: MemoryTodoRowView, filter: TodoFilter) =>
  filter === 'all' || (filter === 'done' ? row.state !== 'open' : row.state === filter);

const TodosTab = ({
  client,
  filter,
  planet,
  onFilter,
  onTodo,
}: {
  readonly client: CommsClient;
  readonly filter: TodoFilter;
  readonly planet: string | undefined;
  readonly onFilter: (filter: TodoFilter, planet: string | undefined) => void;
  readonly onTodo: (id: string) => void;
}) => {
  const now = useNow();
  const todos = useQuery(memoryTodosQuery(client));
  const rows = todos.data?.configured === true ? todos.data.rows : undefined;
  const planets = [...new Set((rows ?? []).map((row) => row.planet))].sort();
  const chosen = planet !== undefined && planets.includes(planet) ? planet : undefined;
  const shown = (rows ?? []).filter(
    (row) => matches(row, filter) && (chosen === undefined || row.planet === chosen),
  );
  return (
    <Stack gap="sm">
      <Status
        error={todos.error}
        pending={todos.isPending}
        configured={todos.data?.configured}
        loading="Loading the to-dos…"
      />
      {rows === undefined ? null : (
        <>
          <ChipGroup
            label="State"
            selectionMode="single"
            layout="row"
            selected={filter}
            onSelect={(id) => onFilter(isTodoFilter(id) ? id : 'open', chosen)}
            items={FILTERS}
          />
          {planets.length < 2 ? null : (
            <ChipGroup
              label="Planet"
              selectionMode="single"
              layout="row"
              selected={chosen ?? ALL_PLANETS}
              onSelect={(id) => onFilter(filter, id === ALL_PLANETS ? undefined : id)}
              items={[
                { id: ALL_PLANETS, label: 'All planets' },
                ...planets.map((name) => ({ id: name, label: name })),
              ]}
            />
          )}
          {shown.length === 0 ? (
            <Text tone="muted">{EMPTY[filter]}</Text>
          ) : (
            <List aria-label="To-dos">
              {shown.map((row) => (
                <ListRow
                  key={row.id}
                  status={{
                    tone: TONES[row.state],
                    pulse: row.investigation !== null && row.state === 'open',
                  }}
                  title={row.title}
                  trailing={since(Date.parse(row.created), now)}
                  meta={todoMeta(row)}
                  onClick={() => onTodo(row.id)}
                />
              ))}
            </List>
          )}
        </>
      )}
    </Stack>
  );
};

// --- Changes ---

const KIND_WORDS = { todo: 'to-do', note: 'note' } as const;

const ChangesTab = ({
  client,
  onEntry,
}: {
  readonly client: CommsClient;
  readonly onEntry: (change: MemoryChangeView) => void;
}) => {
  const now = useNow();
  const changes = useQuery(memoryChangesQuery(client));
  const list = changes.data?.configured === true ? changes.data.changes : undefined;
  return (
    <Stack gap="sm">
      <Status
        error={changes.error}
        pending={changes.isPending}
        configured={changes.data?.configured}
        loading="Loading the changes…"
      />
      {list === undefined ? null : list.length === 0 ? (
        <Text tone="muted">No changes yet.</Text>
      ) : (
        <List aria-label="Recent changes">
          {list.map((change) => (
            <ListRow
              key={`${change.commit}:${change.kind}:${change.id}`}
              status={{
                tone:
                  change.change === 'removed'
                    ? 'muted'
                    : change.change === 'added'
                      ? 'accent'
                      : 'success',
              }}
              title={change.title}
              trailing={since(Date.parse(change.at), now)}
              meta={[
                { text: change.change, tone: change.change === 'removed' ? 'danger' : 'muted' },
                { text: KIND_WORDS[change.kind] },
              ]}
              onClick={() => {
                if (change.exists) onEntry(change);
              }}
            />
          ))}
        </List>
      )}
    </Stack>
  );
};

// --- Notes ---

const noteMatches = (note: NoteSummaryView, search: string) => {
  const text = search.trim().toLowerCase();
  return (
    text === '' ||
    note.title.toLowerCase().includes(text) ||
    note.tags.some((tag) => tag.toLowerCase().includes(text))
  );
};

const NotesTab = ({
  client,
  onNote,
}: {
  readonly client: CommsClient;
  readonly onNote: (id: string) => void;
}) => {
  const now = useNow();
  const [search, setSearch] = useState('');
  const notes = useQuery(notesQuery(client));
  const list = notes.data?.configured === true ? notes.data.notes : undefined;
  const shown = (list ?? []).filter((note) => noteMatches(note, search));
  return (
    <Stack gap="sm">
      <Status
        error={notes.error}
        pending={notes.isPending}
        configured={notes.data?.configured}
        loading="Loading the notes…"
      />
      {list === undefined ? null : list.length === 0 ? (
        <Text tone="muted">The memory core has no notes yet.</Text>
      ) : (
        <>
          <SearchField
            label="Search the notes"
            clearLabel="Clear the search"
            placeholder="Title or tag"
            value={search}
            onChange={setSearch}
          />
          {shown.length === 0 ? (
            <Text tone="muted">No note matches “{search.trim()}”.</Text>
          ) : (
            <List aria-label="Notes">
              {shown.map((note) => (
                <ListRow
                  key={note.id}
                  status={{ tone: 'muted' }}
                  title={note.title}
                  trailing={since(Date.parse(note.created), now)}
                  meta={[
                    ...(note.summary === '' ? [] : [{ text: note.summary }]),
                    ...(note.planet === null ? [] : [{ text: note.planet }]),
                    ...note.tags.map((tag) => ({ text: `#${tag}` })),
                  ]}
                  onClick={() => onNote(note.id)}
                />
              ))}
            </List>
          )}
        </>
      )}
    </Stack>
  );
};

/** `/memory`: the memory core screen with its three tabs. */
export const MemoryPage = ({
  client,
  search,
  onSearch,
  onTodo,
  onNote,
  onBack,
}: {
  readonly client: CommsClient;
  readonly search: MemorySearch;
  readonly onSearch: (search: MemorySearch) => void;
  readonly onTodo: (id: string) => void;
  readonly onNote: (id: string) => void;
  readonly onBack: () => void;
}) => {
  const tab = search.tab ?? 'changes';
  const filter = search.state ?? 'open';
  return (
    <>
      <AppBar
        start={<IconButton icon="back" label="Back" onClick={onBack} />}
        title="Memory core"
        end={<BrainstormAction />}
      />
      <Page header={<Heading level={1}>Memory core</Heading>}>
        <Stack gap="lg">
          <Unreachable client={client} />
          <SegmentedControl
            label="Show"
            layout="inline"
            options={TABS}
            selected={tab}
            onSelect={(chosen) => onSearch({ ...search, tab: chosen })}
          />
          {tab === 'changes' ? (
            <ChangesTab
              client={client}
              onEntry={(change) => (change.kind === 'todo' ? onTodo(change.id) : onNote(change.id))}
            />
          ) : tab === 'todos' ? (
            <TodosTab
              client={client}
              filter={filter}
              planet={search.planet}
              onFilter={(state, planet) => onSearch({ tab, state, planet })}
              onTodo={onTodo}
            />
          ) : (
            <NotesTab client={client} onNote={onNote} />
          )}
        </Stack>
      </Page>
    </>
  );
};

// --- One note ---

/** Code, where a wiki link is text: fenced blocks first, then inline spans. */
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/gu;

/**
 * The body as the note screen shows it: without the first heading when it is the title, which the
 * screen's header shows, and with each wiki link `[[id]]` outside code as a Markdown link to its
 * entry; a link to no entry stays as its id in plain text.
 */
export const noteBody = (note: NoteView): string => {
  const heading = /^# +(.*)$/mu.exec(note.body);
  const body =
    heading !== null && heading[1]?.trim() === note.title
      ? `${note.body.slice(0, heading.index)}${note.body.slice(heading.index + heading[0].length)}`.trim()
      : note.body;
  const byId = new Map(note.links.map((link) => [link.id, link]));
  const linked = (text: string) =>
    text.replace(/\[\[([^\]\n]+)\]\]/gu, (_whole, raw: string) => {
      const id = raw.trim();
      const link = byId.get(id);
      if (link === undefined) return id;
      const path =
        link.kind === 'todo'
          ? `/todos/${encodeURIComponent(id)}`
          : `/memory/notes/${encodeURIComponent(id)}`;
      const label = link.title.replace(/[[\]\\]/gu, (char) => `\\${char}`);
      return `[${label}](${path})`;
    });
  // Split keeps the code parts at the odd places.
  return body
    .split(CODE)
    .map((part, index) => (index % 2 === 1 ? part : linked(part)))
    .join('');
};

const ABSOLUTE = /^[a-z][a-z\d+.-]*:/iu;

/** A link of the body: one of the app's own opens through the router, any other in a new tab. */
const BodyLink = ({ href, children }: { readonly href?: string; readonly children?: ReactNode }) =>
  href === undefined ? (
    <>{children}</>
  ) : (
    <Link href={href} external={ABSOLUTE.test(href)}>
      {children}
    </Link>
  );

/** `/memory/notes/<id>`: one note with its tags and its Markdown body. */
export const NoteScreen = ({
  client,
  id,
  onBack,
}: {
  readonly client: CommsClient;
  readonly id: string;
  readonly onBack: () => void;
}) => {
  const note = useQuery(noteQuery(client, id));
  const data = note.data;
  return (
    <>
      <AppBar
        start={<IconButton icon="back" label="Back" onClick={onBack} />}
        title="Note"
        end={<BrainstormAction />}
      />
      <Page
        header={
          data === undefined ? undefined : (
            <Stack gap="xs">
              <Heading level={1}>{data.title}</Heading>
              <Text tone="muted">
                {[
                  ...(data.planet === null ? [] : [data.planet]),
                  `Made ${new Date(data.created).toLocaleString()}`,
                  ...(data.updated === data.created
                    ? []
                    : [`Changed ${new Date(data.updated).toLocaleString()}`]),
                ].join(' · ')}
              </Text>
            </Stack>
          )
        }
      >
        <Stack gap="lg">
          {note.error === null ? null : <Alert>{note.error.message}</Alert>}
          {data === undefined ? (
            note.isPending ? (
              <Text tone="muted">Loading the note…</Text>
            ) : null
          ) : (
            <>
              {data.tags.length === 0 ? null : (
                <TagList
                  label="Tags"
                  tags={data.tags.map((tag) => ({ id: tag, label: `#${tag}` }))}
                />
              )}
              <Markdown variant="document" text={noteBody(data)} components={{ a: BodyLink }} />
            </>
          )}
        </Stack>
      </Page>
    </>
  );
};
