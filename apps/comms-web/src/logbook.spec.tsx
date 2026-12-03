import { act, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { LogbookEntryView } from './comms-client.js';
import { fakeClient, LOGBOOK_PAGE, renderApp } from './testing.js';

const entry = (seq: number, overrides: Partial<LogbookEntryView> = {}): LogbookEntryView => ({
  id: `e${seq}`,
  seq,
  at: Date.now() - 60_000,
  kind: 'missions',
  type: 'state',
  planet: 'pocket-comms',
  text: `Entry ${seq}`,
  ...overrides,
});

const entries = [
  entry(5, { kind: 'agents', text: 'kirk is done.' }),
  entry(4, { kind: 'autopilot', planet: undefined, text: 'Autopilot window opened.' }),
  entry(3, { kind: 'preflight', text: "pocket-comms's preflight turned no-go: ci-green." }),
  entry(2, { kind: 'missions', planet: 'pocket-lens', text: 'Mission #7: working → merged.' }),
  entry(1, { kind: 'planets', text: 'pocket-comms was registered.' }),
];

const logbook = () => screen.findByRole('list', { name: 'Logbook' });

describe('the logbook page', () => {
  it('opens from Mission Control and from Activity', async () => {
    const { router } = renderApp({
      client: fakeClient({ logbook: entries }).client,
      path: '/missions',
    });

    await userEvent.click(await screen.findByRole('link', { name: 'Logbook' }));
    expect(await logbook()).toBeDefined();
    expect(router.state.location.pathname).toBe('/logbook');

    await router.navigate({ to: '/activity' });
    await userEvent.click(await screen.findByRole('link', { name: 'Logbook' }));
    expect(router.state.location.search).toEqual({ kind: 'agents' });
  });

  it('lists every kind newest first, with its kind and planet', async () => {
    renderApp({ client: fakeClient({ logbook: entries }).client, path: '/logbook' });

    const items = within(await logbook()).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringMatching(/kirk is done\..*Agents.*pocket-comms/u),
      expect.stringMatching(/Autopilot window opened\..*Autopilot$/u),
      expect.stringMatching(/turned no-go: ci-green\..*Preflight.*pocket-comms/u),
      expect.stringMatching(/working → merged\..*Missions.*pocket-lens/u),
      expect.stringMatching(/was registered\..*Planets.*pocket-comms/u),
    ]);
  });

  it('filters by planet and kind together, and keeps the filter in the address', async () => {
    const fake = fakeClient({
      logbook: entries,
      planets: [
        { name: 'pocket-comms', open: true },
        { name: 'pocket-lens', open: false },
      ],
    });
    const { router } = renderApp({ client: fake.client, path: '/logbook' });
    await logbook();

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Planet' }), 'pocket-lens');
    await userEvent.click(screen.getByRole('row', { name: 'Missions' }));

    expect(router.state.location.search).toEqual({ planet: 'pocket-lens', kind: 'missions' });
    await screen.findByText('Mission #7: working → merged.');
    expect(within(await logbook()).getAllByRole('listitem')).toHaveLength(1);
    expect(fake.state.logbookReads.at(-1)).toEqual({ planet: 'pocket-lens', kind: 'missions' });
  });

  it('loads older entries page by page', async () => {
    const many = Array.from({ length: LOGBOOK_PAGE + 3 }, (_, index) =>
      entry(LOGBOOK_PAGE + 3 - index),
    );
    renderApp({ client: fakeClient({ logbook: many }).client, path: '/logbook' });

    expect(within(await logbook()).getAllByRole('listitem')).toHaveLength(LOGBOOK_PAGE);
    await userEvent.click(screen.getByRole('button', { name: 'Load older entries' }));

    expect(await screen.findByText('Entry 1')).toBeDefined();
    expect(within(await logbook()).getAllByRole('listitem')).toHaveLength(LOGBOOK_PAGE + 3);
    expect(screen.queryByRole('button', { name: 'Load older entries' })).toBeNull();
  });

  it('shows a new entry as it is written', async () => {
    const fake = fakeClient({ logbook: [entry(1)] });
    renderApp({ client: fake.client, path: '/logbook' });
    await screen.findByText('Entry 1');

    fake.state.logbook = [entry(2), entry(1)];
    act(() => fake.emitLogbook());

    expect(await screen.findByText('Entry 2')).toBeDefined();
  });

  it('says so when the server has no database', async () => {
    renderApp({ client: fakeClient({ logbookSetUp: false }).client, path: '/logbook' });

    expect(await screen.findByText(/The logbook is not set up/u)).toBeDefined();
  });
});
