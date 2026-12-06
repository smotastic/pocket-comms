import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { TodoView } from './comms-client.js';
import { fakeClient, renderApp } from './testing.js';

const todo = (overrides: Partial<TodoView> = {}): TodoView => ({
  id: '2026-12-05-vm-disk-filling',
  title: 'Colima VM disk / is 84 % full',
  source: 'alert',
  planet: 'pocket-cloud',
  status: 'open',
  created: new Date(Date.now() - 8 * 60_000).toISOString(),
  resolved: null,
  startsAt: '2026-12-05T08:14:00Z',
  labels: { alertname: 'VmDiskFilling', severity: 'warning' },
  description: 'Check `docker system df`.',
  links: [{ label: 'Source', url: 'http://prometheus.test/graph' }],
  diagnosis: null,
  investigation: null,
  otherFirings: [],
  ...overrides,
});

const withTodos = (...todos: ReadonlyArray<TodoView>) =>
  fakeClient({ todos: new Map(todos.map((each) => [each.id, each])) });

describe('the to-dos (spec 051)', () => {
  it('shows the open to-dos on the overview, above the agents, and opens one', async () => {
    const { client } = withTodos(
      todo(),
      todo({
        id: 'b',
        title: 'Ingestor stalled',
        created: new Date(Date.now() - 2 * 3_600_000).toISOString(),
        resolved: '2026-12-05T09:00:00Z',
      }),
      todo({ id: 'c', title: 'Closed one', status: 'done' }),
    );
    const { router } = renderApp({ client });

    const section = await screen.findByRole('region', { name: 'To-dos' });
    expect(within(section).getByText('Colima VM disk / is 84 % full')).toBeTruthy();
    expect(within(section).getByText('resolved')).toBeTruthy();
    expect(within(section).queryByText('Closed one')).toBeNull();
    expect(within(section).getByText('8m')).toBeTruthy();

    await userEvent.click(within(section).getByRole('button', { name: /Colima VM disk/u }));
    expect(router.state.location.pathname).toBe('/todos/2026-12-05-vm-disk-filling');
  });

  it('shows one row per alert on the overview, the open ones only (spec 055)', async () => {
    const row = {
      id: 'disk-2',
      title: 'Disk is 91 % full',
      source: 'alert' as const,
      planet: 'pocket-cloud',
      status: 'open' as const,
      created: new Date().toISOString(),
      resolved: null,
      investigation: null,
      state: 'open' as const,
      firings: 2,
    };
    const { client } = fakeClient({
      memoryRows: [
        row,
        { ...row, id: 'cpu-1', title: 'CPU', status: 'done', state: 'closed-by-itself' },
      ],
    });
    const { router } = renderApp({ client });

    const section = await screen.findByRole('region', { name: 'To-dos' });
    expect(within(section).getAllByRole('button')).toHaveLength(1);
    expect(within(section).queryByText('CPU')).toBeNull();
    await userEvent.click(within(section).getByRole('button', { name: /Disk is 91/u }));
    expect(router.state.location.pathname).toBe('/todos/disk-2');
  });

  it('shows no section without a memory core or without open to-dos', async () => {
    const { client } = fakeClient({ memoryCore: false, todos: new Map([['a', todo()]]) });
    renderApp({ client });
    await screen.findByText('No agents are running');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'To-dos' })).toBeNull());
  });

  it('shows a to-do with its alert, links and diagnosis', async () => {
    renderApp({
      client: withTodos(todo({ diagnosis: 'The **build cache** grew.' })).client,
      path: '/todos/2026-12-05-vm-disk-filling',
    });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Colima VM disk / is 84 % full' }),
    ).toBeTruthy();
    expect(screen.getByText(/alert · pocket-cloud · Firing/u)).toBeTruthy();
    expect(screen.getByText('severity')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Source' }).getAttribute('href')).toBe(
      'http://prometheus.test/graph',
    );
    const diagnosis = screen.getByRole('region', { name: 'Diagnosis' });
    expect(await within(diagnosis).findByText('build cache')).toBeTruthy();
  });

  it('starts an investigation with the chosen agent and opens it', async () => {
    const fake = withTodos(todo());
    const { router } = renderApp({
      client: fake.client,
      path: '/todos/2026-12-05-vm-disk-filling',
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Investigate' }));
    const form = await screen.findByRole('form', { name: /Investigate Colima/u });
    expect(within(form).getByText(/chore\/investigate-2026-12-05-vm-disk-filling/u)).toBeTruthy();
    await userEvent.click(within(form).getByRole('button', { name: 'Start Claude' }));

    expect(fake.calls.investigations).toEqual([['2026-12-05-vm-disk-filling', 'claude']]);
    await waitFor(() => expect(router.state.location.pathname).toBe('/agents/chore-investigate-x'));
  });

  it('opens a running investigation instead of starting a second one', async () => {
    renderApp({
      client: withTodos(
        todo({ investigation: { branch: 'chore/investigate-x', agent: 'inv-agent', live: true } }),
      ).client,
      path: '/todos/2026-12-05-vm-disk-filling',
    });

    const open = await screen.findByRole('link', { name: 'Open investigation' });
    expect(open.getAttribute('href')).toBe('/agents/inv-agent');
    expect(screen.queryByRole('button', { name: 'Investigate' })).toBeNull();
  });

  it('names the branch of an investigation whose agent is gone, with no second Investigate', async () => {
    renderApp({
      client: withTodos(
        todo({ investigation: { branch: 'chore/investigate-x', agent: 'gone', live: false } }),
      ).client,
      path: '/todos/2026-12-05-vm-disk-filling',
    });

    expect(await screen.findByText(/chore\/investigate-x has no running agent/u)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Investigate' })).toBeNull();
  });

  it('marks a to-do done and goes back to the list', async () => {
    const fake = withTodos(todo());
    const { router } = renderApp({
      client: fake.client,
      path: '/todos/2026-12-05-vm-disk-filling',
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Mark done' }));

    expect(fake.calls.todosDone).toEqual(['2026-12-05-vm-disk-filling']);
    await waitFor(() => expect(router.state.location.pathname).toBe('/memory'));
    expect(router.state.location.search).toMatchObject({ tab: 'todos' });
    expect(await screen.findByText('No open to-dos.')).toBeTruthy();
  });

  it('lists the other firings of the alert and opens one (spec 052)', async () => {
    const { router } = renderApp({
      client: withTodos(
        todo({
          otherFirings: [
            { id: 'disk-2', state: 'closed-by-itself', startsAt: '2026-12-04T08:00:00Z' },
            { id: 'disk-1', state: 'done', startsAt: '2026-12-03T08:00:00Z' },
          ],
        }),
        todo({ id: 'disk-2', title: 'Earlier one' }),
      ).client,
      path: '/todos/2026-12-05-vm-disk-filling',
    });

    const list = await screen.findByRole('list', { name: 'Other firings' });
    expect(within(list).getAllByRole('button')).toHaveLength(2);
    expect(within(list).getByText('closed by itself')).toBeTruthy();
    await userEvent.click(within(list).getAllByRole('button')[0] ?? list);
    await waitFor(() => expect(router.state.location.pathname).toBe('/todos/disk-2'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Earlier one' })).toBeTruthy();
  });

  it('shows no other firings for an alert that fired once', async () => {
    renderApp({ client: withTodos(todo()).client, path: '/todos/2026-12-05-vm-disk-filling' });
    await screen.findByRole('heading', { level: 1, name: 'Colima VM disk / is 84 % full' });
    expect(screen.queryByRole('region', { name: 'Other firings' })).toBeNull();
  });
});
