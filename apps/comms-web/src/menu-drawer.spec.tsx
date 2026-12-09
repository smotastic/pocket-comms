import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { TodoView } from './comms-client.js';
import { fakeClient, renderApp } from './testing.js';

const todo = (id: string): TodoView => ({
  id,
  title: `To-do ${id}`,
  source: 'alert',
  planet: 'pocket-cloud',
  status: 'open',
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

const openMenu = async (name: string | RegExp = /^Menu/u) => {
  await userEvent.click(await screen.findByRole('button', { name }));
  return screen.findByRole('list', { name: 'Places' });
};

describe("the overview's menu drawer (spec 053)", () => {
  it('has only Menu, Brainstorm and Planets in the top bar, in that order', async () => {
    renderApp({ client: fakeClient().client });

    const banner = await screen.findByRole('banner');
    await within(banner).findByRole('button', { name: 'Menu' });
    expect(within(banner).getAllByRole('button')).toEqual([
      within(banner).getByRole('button', { name: 'Menu' }),
      within(banner).getByRole('button', { name: 'Brainstorm' }),
      within(banner).getByRole('button', { name: 'Planets' }),
    ]);
  });

  it('counts the new missions on the Menu button and lists the places with their counts', async () => {
    const { client } = fakeClient({
      missions: { queue: [], log: [], newCount: 2 },
      todos: new Map([['a', todo('a')]]),
    });
    renderApp({ client });

    const places = await openMenu('Menu, 2 new missions');

    const rows = within(places).getAllByRole('link');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Mission Control2 new',
      'Memory core1 open to-do',
      'Logbook',
      'Settings',
    ]);
  });

  it('highlights the new missions on their row with a badge', async () => {
    const { client } = fakeClient({ missions: { queue: [], log: [], newCount: 2 } });
    renderApp({ client });

    const places = await openMenu('Menu, 2 new missions');

    // The kit's Badge, in the accent tone of the Menu button's count.
    const badge = within(places).getByText('2 new');
    expect(badge.getAttribute('data-slot')).toBe('badge');
    expect(badge.getAttribute('data-tone')).toBe('accent');
    expect(within(places).getByRole('link', { name: 'Mission Control 2 new' })).toBeTruthy();
  });

  it('says when there is nothing new, in the plural for many', async () => {
    const { client } = fakeClient({
      todos: new Map([
        ['a', todo('a')],
        ['b', todo('b')],
      ]),
    });
    renderApp({ client });

    const places = await openMenu('Menu');

    expect(within(places).getByText('No new missions')).toBeTruthy();
    expect(within(places).getByText('2 open to-dos')).toBeTruthy();
  });

  it('shows no to-do count without a memory core', async () => {
    renderApp({ client: fakeClient({ memoryCore: false }).client });
    const places = await openMenu();
    await within(places).findByText('No new missions');
    expect(within(places).getByRole('link', { name: 'Memory core' }).textContent).toBe(
      'Memory core',
    );
  });

  it.each([
    ['Mission Control', '/missions'],
    ['Memory core', '/memory'],
    ['Logbook', '/logbook'],
    ['Settings', '/settings'],
  ])('opens %s and closes the drawer', async (place, path) => {
    const { router } = renderApp({ client: fakeClient().client });
    const places = await openMenu();

    await userEvent.click(within(places).getByRole('link', { name: new RegExp(`^${place}`, 'u') }));

    await waitFor(() => expect(router.state.location.pathname).toBe(path));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Places' })).toBeNull());
  });

  it('closes with its Close button and stays on the overview', async () => {
    const { router } = renderApp({ client: fakeClient().client });
    await openMenu();

    await userEvent.click(screen.getByRole('button', { name: 'Close the menu' }));

    await waitFor(() => expect(screen.queryByRole('list', { name: 'Places' })).toBeNull());
    expect(router.state.location.pathname).toBe('/');
  });
});
