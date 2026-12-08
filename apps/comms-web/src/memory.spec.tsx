import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { RequestError, type MemoryTodoRowView, type NoteView } from './comms-client.js';
import { fakeClient, renderApp } from './testing.js';

const row = (overrides: Partial<MemoryTodoRowView> = {}): MemoryTodoRowView => ({
  id: 'disk-3',
  title: 'Disk is 91 % full',
  source: 'alert',
  planet: 'pocket-cloud',
  status: 'open',
  created: new Date(Date.now() - 12 * 60_000).toISOString(),
  resolved: null,
  investigation: null,
  state: 'open',
  firings: 1,
  ...overrides,
});

const closed = (overrides: Partial<MemoryTodoRowView> = {}) =>
  row({
    status: 'done',
    resolved: '2026-12-05T09:00:00Z',
    state: 'closed-by-itself',
    ...overrides,
  });

const withRows = (...rows: ReadonlyArray<MemoryTodoRowView>) => {
  const fake = fakeClient();
  fake.state.memoryRows = rows;
  return fake;
};

describe('the memory core screen (spec 052)', () => {
  it('opens from the overview on the Changes tab', async () => {
    const { client } = fakeClient();
    const { router } = renderApp({ client });

    await userEvent.click(await screen.findByRole('button', { name: 'Menu' }));
    await userEvent.click(await screen.findByRole('link', { name: /^Memory core/u }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/memory'));
    expect((await screen.findAllByRole('heading', { name: 'Memory core' })).length).toBeGreaterThan(
      0,
    );
    expect(screen.getByRole('radio', { name: 'Changes' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(await screen.findByText('No changes yet.')).toBeTruthy();
  });

  it('lists the changes, newest first, and opens an entry that still exists', async () => {
    const { client, state } = fakeClient();
    const at = new Date(Date.now() - 2 * 3_600_000).toISOString();
    state.changes = [
      {
        commit: 'b',
        at,
        id: 'disk-3',
        kind: 'todo',
        change: 'added',
        title: 'Disk is 91 % full',
        exists: true,
      },
      { commit: 'a', at, id: 'old', kind: 'note', change: 'removed', title: 'old', exists: false },
      {
        commit: 'a',
        at,
        id: 'docker-cache',
        kind: 'note',
        change: 'changed',
        title: 'Docker cache',
        exists: true,
      },
    ];
    const { router } = renderApp({ client, path: '/memory' });

    const list = await screen.findByRole('list', { name: 'Recent changes' });
    const rows = within(list).getAllByRole('button');
    expect(rows.map((each) => each.textContent)).toEqual([
      expect.stringContaining('Disk is 91 % full'),
      expect.stringContaining('old'),
      expect.stringContaining('Docker cache'),
    ]);
    expect(within(list).getByText('removed')).toBeTruthy();
    expect(within(list).getAllByText('2h')).toHaveLength(3);

    await userEvent.click(within(list).getByRole('button', { name: /old/u }));
    expect(router.state.location.pathname).toBe('/memory');
    await userEvent.click(within(list).getByRole('button', { name: /Docker cache/u }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/memory/notes/docker-cache'));
  });

  it('shows one row per alert with fired N× and closed by itself, filtered by state', async () => {
    const { client } = withRows(
      row({ id: 'cpu', title: 'CPU is high', firings: 2 }),
      closed({ id: 'disk', title: 'Disk is 91 % full', firings: 3 }),
      row({ id: 'pg', title: 'Postgres', status: 'done', state: 'done' }),
    );
    const { router } = renderApp({ client, path: '/memory?tab=todos' });

    let list = await screen.findByRole('list', { name: 'To-dos' });
    expect(within(list).getAllByRole('button')).toHaveLength(1);
    expect(within(list).getByText('fired 2×')).toBeTruthy();

    await userEvent.click(screen.getByRole('row', { name: 'Closed by itself' }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({
        tab: 'todos',
        state: 'closed-by-itself',
      }),
    );
    list = await screen.findByRole('list', { name: 'To-dos' });
    expect(within(list).getByText('Disk is 91 % full')).toBeTruthy();
    expect(within(list).getByText('closed by itself')).toBeTruthy();
    expect(within(list).getByText('fired 3×')).toBeTruthy();

    await userEvent.click(screen.getByRole('row', { name: 'Done' }));
    list = await screen.findByRole('list', { name: 'To-dos' });
    await waitFor(() => expect(within(list).getAllByRole('button')).toHaveLength(2));

    await userEvent.click(screen.getByRole('row', { name: 'All' }));
    list = await screen.findByRole('list', { name: 'To-dos' });
    await waitFor(() => expect(within(list).getAllByRole('button')).toHaveLength(3));

    await userEvent.click(within(list).getByRole('button', { name: /Postgres/u }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/todos/pg'));
  });

  it('goes back from a to-do to the To-dos tab with its filters', async () => {
    const fake = withRows(row({ id: 'a', title: 'Old one', status: 'done', state: 'done' }));
    fake.state.todos.set('a', {
      id: 'a',
      title: 'Old one',
      source: 'alert',
      planet: 'pocket-cloud',
      status: 'done',
      created: new Date().toISOString(),
      resolved: null,
      startsAt: '2026-12-05T08:14:00Z',
      labels: {},
      description: '',
      links: [],
      diagnosis: null,
      investigation: null,
      otherFirings: [],
    });
    const { router } = renderApp({ client: fake.client, path: '/memory?tab=todos&state=done' });

    await userEvent.click(await screen.findByRole('button', { name: /Old one/u }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/todos/a'));
    await userEvent.click(await screen.findByRole('button', { name: 'Back' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/memory'));
    expect(router.state.location.search).toMatchObject({ tab: 'todos', state: 'done' });
  });

  it('filters by planet only when the to-dos are on two or more planets', async () => {
    const { client } = withRows(row({ id: 'a', title: 'On cloud' }));
    renderApp({ client, path: '/memory?tab=todos' });
    await screen.findByRole('list', { name: 'To-dos' });
    expect(screen.getByRole('grid', { name: 'State' })).toBeTruthy();
    expect(screen.queryByRole('grid', { name: 'Planet' })).toBeNull();
  });

  it('narrows the rows to a planet', async () => {
    const { client } = withRows(
      row({ id: 'a', title: 'On cloud' }),
      row({ id: 'b', title: 'On comms', planet: 'pocket-comms' }),
    );
    const { router } = renderApp({ client, path: '/memory?tab=todos' });

    expect(await screen.findByRole('grid', { name: 'Planet' })).toBeTruthy();
    await userEvent.click(screen.getByRole('row', { name: 'pocket-comms' }));

    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ planet: 'pocket-comms' }),
    );
    const list = await screen.findByRole('list', { name: 'To-dos' });
    await waitFor(() => expect(within(list).getAllByRole('button')).toHaveLength(1));
    expect(within(list).getByText('On comms')).toBeTruthy();
  });

  it('says what each filter has none of', async () => {
    const { client } = withRows();
    renderApp({ client, path: '/memory?tab=todos' });
    expect(await screen.findByText('No open to-dos.')).toBeTruthy();
    await userEvent.click(screen.getByRole('row', { name: 'Closed by itself' }));
    expect(await screen.findByText('No to-dos closed by themselves.')).toBeTruthy();
    await userEvent.click(screen.getByRole('row', { name: 'Done' }));
    expect(await screen.findByText('No done to-dos.')).toBeTruthy();
    await userEvent.click(screen.getByRole('row', { name: 'All' }));
    expect(await screen.findByText('No to-dos.')).toBeTruthy();
  });

  it('says when the instance has no memory core, and links to Settings', async () => {
    const { client } = fakeClient({ memoryCore: false });
    const { router } = renderApp({ client, path: '/memory' });
    expect(await screen.findByText(/This instance has no memory core/u)).toBeTruthy();
    expect(screen.queryByText(/COMMS_MEMORY_CORE/u)).toBeNull();

    await userEvent.click(screen.getByRole('link', { name: 'Set it in Settings' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/settings'));
  });

  it('shows why the memory core is not reachable, and still lists its entries', async () => {
    const { client, state } = fakeClient();
    state.memoryRows = [row()];
    state.memoryCoreSettings = {
      ...state.memoryCoreSettings,
      setting: {
        host: 'github',
        url: 'https://github.com/smotastic/memory-core.git',
        access: 'token',
        tokenSet: true,
      },
      status: { state: 'failing', reason: 'GitHub refused the token.', at: '2026-12-07T10:00:00Z' },
    };
    renderApp({ client, path: '/memory?tab=todos' });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(
      'The memory core cannot be reached: GitHub refused the token.',
    );
    expect(within(alert).getByRole('link', { name: 'Open Settings' })).toBeTruthy();
    expect(await screen.findByText('Disk is 91 % full')).toBeTruthy();
  });

  it('lists a local memory core with no alert (spec 066)', async () => {
    const { client, state } = fakeClient();
    state.memoryRows = [row()];
    state.memoryCoreSettings = {
      ...state.memoryCoreSettings,
      setting: { access: 'local' },
      author: { name: 'Pocket Comms', email: 'pocket-comms@localhost' },
      status: { state: 'local', at: '2026-12-08T10:00:00Z' },
    };
    renderApp({ client, path: '/memory?tab=todos' });

    expect(await screen.findByText('Disk is 91 % full')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the error when the memory core cannot be read', async () => {
    const { client, state } = fakeClient();
    state.memoryFailure = new RequestError('The memory core cannot be read.', 503);
    renderApp({ client, path: '/memory?tab=todos' });
    expect(await screen.findByText('The memory core cannot be read.')).toBeTruthy();
  });

  it('opens the To-dos tab for the old address /todos', async () => {
    const { client } = withRows(row());
    const { router } = renderApp({ client, path: '/todos' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/memory'));
    expect(router.state.location.search).toMatchObject({ tab: 'todos' });
    expect(await screen.findByRole('list', { name: 'To-dos' })).toBeTruthy();
  });
});

const note = (overrides: Partial<NoteView> = {}): NoteView => ({
  id: 'docker-cache',
  title: 'Disk fills from Docker build cache',
  tags: ['disk', 'docker'],
  created: new Date(Date.now() - 24 * 3_600_000).toISOString(),
  updated: new Date(Date.now() - 24 * 3_600_000).toISOString(),
  summary: '',
  planet: null,
  body: '# Disk fills from Docker build cache\n\nSee [[disk-3]], [[deploy]] and [[nowhere]].',
  links: [
    { id: 'disk-3', kind: 'todo', title: 'Disk is 91 % full' },
    { id: 'deploy', kind: 'note', title: 'How a release deploys' },
  ],
  ...overrides,
});

describe('the memory core notes (spec 052)', () => {
  const withNotes = (...notes: ReadonlyArray<NoteView>) =>
    fakeClient({ notes: new Map(notes.map((each) => [each.id, each])) });

  it('lists the notes with their tags and finds them by title or tag', async () => {
    const { client } = withNotes(
      note(),
      note({ id: 'deploy', title: 'How a release deploys', tags: ['deploy'] }),
    );
    renderApp({ client, path: '/memory?tab=notes' });

    const list = await screen.findByRole('list', { name: 'Notes' });
    expect(within(list).getAllByRole('button')).toHaveLength(2);
    expect(within(list).getByText('#docker')).toBeTruthy();
    expect(within(list).getAllByText('1d').length).toBeGreaterThan(0);

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search the notes' }), 'DOCKER');
    await waitFor(() => expect(within(list).getAllByRole('button')).toHaveLength(1));
    expect(within(list).getByText('Disk fills from Docker build cache')).toBeTruthy();

    await userEvent.clear(screen.getByRole('searchbox', { name: 'Search the notes' }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search the notes' }), 'release');
    await waitFor(() => expect(within(list).getAllByRole('button')).toHaveLength(1));

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search the notes' }), 'zzz');
    expect(await screen.findByText(/No note matches/u)).toBeTruthy();
  });

  it('opens a note with its tags and Markdown, and its wiki links open their entries', async () => {
    const { client } = withNotes(note());
    const { router } = renderApp({ client, path: '/memory?tab=notes' });

    await userEvent.click(await screen.findByRole('button', { name: /Disk fills from Docker/u }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/memory/notes/docker-cache'));

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Disk fills from Docker build cache' }),
    ).toBeTruthy();
    expect(within(screen.getByRole('grid', { name: 'Tags' })).getByText('#docker')).toBeTruthy();
    expect(
      (await screen.findByRole('link', { name: 'How a release deploys' })).getAttribute('href'),
    ).toBe('/memory/notes/deploy');
    expect(screen.queryByRole('link', { name: 'nowhere' })).toBeNull();
    expect(screen.getByText(/and nowhere\./u)).toBeTruthy();

    await userEvent.click(screen.getByRole('link', { name: 'Disk is 91 % full' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/todos/disk-3'));
  });

  it('shows the title once and keeps wiki links in code as written', async () => {
    const { client } = withNotes(
      note({
        body: '# Disk fills from Docker build cache\n\nWrite `[[disk-3]]` to link.\n\n```\n[[deploy]]\n```\n\nOr see [[deploy]].',
      }),
    );
    renderApp({ client, path: '/memory/notes/docker-cache' });

    expect(await screen.findByRole('link', { name: 'How a release deploys' })).toBeTruthy();
    expect(
      screen.getAllByRole('heading', { name: 'Disk fills from Docker build cache' }),
    ).toHaveLength(1);
    expect(screen.getByText('[[disk-3]]')).toBeTruthy();
    expect(screen.getByText('[[deploy]]')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'How a release deploys' })).toHaveLength(1);
  });

  it('shows the summary and planet of a note in the list, and its planet and change on its screen', async () => {
    const { client } = withNotes(
      note({
        summary: 'docker builder prune frees the disk.',
        planet: 'pocket-cloud',
        updated: '2026-12-06T10:00:00.000Z',
      }),
    );
    renderApp({ client, path: '/memory?tab=notes' });

    const list = await screen.findByRole('list', { name: 'Notes' });
    expect(within(list).getByText('docker builder prune frees the disk.')).toBeTruthy();
    expect(within(list).getByText('pocket-cloud')).toBeTruthy();

    await userEvent.click(within(list).getByRole('button', { name: /Disk fills from Docker/u }));
    expect(await screen.findByText(/pocket-cloud · Made .* · Changed /u)).toBeTruthy();
    expect(
      screen.getByText(new RegExp(new Date('2026-12-06T10:00:00.000Z').toLocaleString(), 'u')),
    ).toBeTruthy();
  });

  it('says when the memory core has no notes', async () => {
    renderApp({ client: fakeClient().client, path: '/memory?tab=notes' });
    expect(await screen.findByText('The memory core has no notes yet.')).toBeTruthy();
  });

  it('says when a note is not there', async () => {
    renderApp({ client: fakeClient().client, path: '/memory/notes/missing' });
    expect(await screen.findByText('The memory core has no note missing.')).toBeTruthy();
  });
});
