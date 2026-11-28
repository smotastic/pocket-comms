import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { MissionView } from './comms-client.js';
import { fakeClient, renderApp } from './testing.js';

afterEach(cleanup);

const mission = (overrides: Partial<MissionView> & Pick<MissionView, 'id'>): MissionView => ({
  planet: 'pocket-home',
  issue: { number: 7, title: 'Fix the header', url: 'http://gitea.test/7' },
  lane: 'hop',
  state: 'queued',
  sentAt: Date.now() - 3_600_000,
  ...overrides,
});

describe('Mission Control (spec 035)', () => {
  it('counts the new missions on the start screen and opens Mission Control', async () => {
    const { router } = renderApp({
      client: fakeClient({ missions: { queue: [], log: [], newCount: 3 } }).client,
    });

    await userEvent.click(
      await screen.findByRole('button', { name: 'Mission Control, 3 new missions' }),
    );

    expect(router.state.location.pathname).toBe('/missions');
  });

  it('shows one row per mission and marks the log seen', async () => {
    const now = Date.now();
    const fake = fakeClient({
      missions: {
        running: mission({ id: 'r', state: 'deploying', startedAt: now - 12 * 60_000 }),
        queue: [mission({ id: 'q', issue: { number: 8, title: 'Albums', url: 'http://g/8' } })],
        log: [
          mission({
            id: 'm',
            state: 'deployed',
            isNew: true,
            issue: { number: 5, title: 'Search', url: 'http://g/5' },
            finishedAt: now - 2 * 3_600_000,
            versions: ['home-v0.7.0'],
            outcome: 'Added search and merged #12.',
          }),
        ],
        newCount: 1,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const running = await screen.findByRole('region', { name: 'Running mission' });
    expect(
      within(running).getByRole('button', { name: /pocket-home #7 Fix the header/u }),
    ).toBeDefined();
    expect(within(running).getByText('Deploying')).toBeDefined();
    expect(within(running).getByText('12m')).toBeDefined();
    const queue = screen.getByRole('list', { name: 'Mission queue' });
    expect(within(queue).getByText('pocket-home #8 Albums')).toBeDefined();
    const log = screen.getByRole('list', { name: 'Mission log' });
    expect(within(log).getByText('New')).toBeDefined();
    expect(within(log).getByText('Deployed home-v0.7.0')).toBeDefined();
    expect(within(log).getByText('2h')).toBeDefined();
    // The details wait in the sheet.
    expect(within(log).queryByText('Added search and merged #12.')).toBeNull();
    await waitFor(() => expect(fake.calls.missionsSeen).toBe(1));
  });

  it('marks the rows that need the owner', async () => {
    const fake = fakeClient({
      missions: {
        running: mission({ id: 'r', state: 'waiting' }),
        queue: [],
        log: [
          mission({
            id: 'w',
            state: 'awaiting-deploy',
            issue: { number: 1, title: 'A', url: 'http://g/1' },
          }),
          mission({ id: 'd', state: 'down', issue: { number: 2, title: 'B', url: 'http://g/2' } }),
          mission({
            id: 'l',
            state: 'deploy-lost',
            issue: { number: 3, title: 'C', url: 'http://g/3' },
          }),
          mission({
            id: 'p',
            state: 'rolled-back',
            fixIssue: 9,
            issue: { number: 4, title: 'D', url: 'http://g/4' },
          }),
          mission({
            id: 'b',
            state: 'rolled-back',
            issue: { number: 5, title: 'E', url: 'http://g/5' },
          }),
          mission({
            id: 'f',
            state: 'deployed',
            issue: { number: 6, title: 'F', url: 'http://g/6' },
          }),
        ],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const running = await screen.findByRole('region', { name: 'Running mission' });
    expect(within(running).getByRole('button', { name: /^Needs you/u })).toBeDefined();
    const log = screen.getByRole('list', { name: 'Mission log' });
    const marked = within(log)
      .getAllByRole('button')
      .filter((row) => row.textContent?.startsWith('Needs you'))
      .map((row) => within(row).getByText(/^pocket-home #/u).textContent);
    expect(marked).toEqual([
      'pocket-home #1 A',
      'pocket-home #2 B',
      'pocket-home #3 C',
      'pocket-home #4 D',
    ]);
  });

  it('shows the last 10 of the log, and all on Show all', async () => {
    const fake = fakeClient({
      missions: {
        queue: [],
        log: Array.from({ length: 12 }, (_, index) =>
          mission({
            id: `m${index}`,
            state: 'deployed',
            issue: { number: index + 1, title: `Mission ${index + 1}`, url: 'http://g' },
          }),
        ),
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const log = await screen.findByRole('list', { name: 'Mission log' });
    expect(within(log).getAllByRole('button')).toHaveLength(10);
    expect(within(log).queryByText('pocket-home #11 Mission 11')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(within(log).getAllByRole('button')).toHaveLength(12);
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
  });

  it('opens a running mission in a sheet with its details, Abort and Resume', async () => {
    const fake = fakeClient({
      missions: {
        running: mission({
          id: 'r',
          state: 'lost',
          agent: 'fix-7-header',
          pullRequest: { number: 12, url: 'http://g/pulls/12' },
          reason: 'Its agent is gone.',
        }),
        queue: [mission({ id: 'q', issue: { number: 8, title: 'Albums', url: 'http://g/8' } })],
        log: [],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const running = await screen.findByRole('region', { name: 'Running mission' });
    await userEvent.click(within(running).getByRole('button', { name: /#7 Fix the header/u }));
    const sheet = screen.getByRole('dialog', { name: 'pocket-home #7' });
    expect(
      within(sheet).getByRole('link', { name: 'pocket-home #7 Fix the header' }),
    ).toBeDefined();
    expect(within(sheet).getByText('Lost')).toBeDefined();
    expect(within(sheet).getByText('Its agent is gone.')).toBeDefined();
    expect(within(sheet).getByRole('link', { name: 'Pull request #12' })).toBeDefined();
    expect(within(sheet).getByRole('link', { name: 'Open its agent' })).toBeDefined();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Resume' }));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Abort' }));
    await waitFor(() => expect(fake.calls.missionRequests).toEqual(['resume r', 'abort r']));

    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    const queue = screen.getByRole('list', { name: 'Mission queue' });
    await userEvent.click(within(queue).getByRole('button', { name: /#8 Albums/u }));
    const queued = screen.getByRole('dialog', { name: 'pocket-home #8' });
    await userEvent.click(within(queued).getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(fake.calls.missionRequests).toEqual(['resume r', 'abort r', 'remove q']),
    );
  });

  it('offers no Abort while a mission releases or deploys', async () => {
    const fake = fakeClient({
      missions: {
        running: mission({ id: 'd', state: 'deploying' }),
        queue: [],
        log: [],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const running = await screen.findByRole('region', { name: 'Running mission' });
    await userEvent.click(within(running).getByRole('button', { name: /#7 Fix the header/u }));
    const sheet = screen.getByRole('dialog', { name: 'pocket-home #7' });
    expect(within(sheet).getByText('Deploying')).toBeDefined();
    expect(within(sheet).queryByRole('button', { name: 'Abort' })).toBeNull();
  });

  it('shows a finished mission in a sheet with its outcome, versions, fix issue and Deploy (spec 036)', async () => {
    const now = Date.now();
    const fake = fakeClient({
      missions: {
        queue: [],
        log: [
          mission({
            id: 'w',
            state: 'awaiting-deploy',
            finishedAt: now,
            issue: { number: 1, title: 'Waits', url: 'http://g/1' },
            outcome: 'Merged #12; waits for the deploy.',
            reason: 'home-server-v0.10.0 holds a database migration.',
            pullRequest: { number: 12, url: 'http://g/pulls/12' },
          }),
          mission({
            id: 'r',
            state: 'rolled-back',
            finishedAt: now,
            startedAt: now - 30 * 60_000,
            issue: { number: 2, title: 'Rolled', url: 'http://g/2' },
            versions: ['home-server-v0.9.1'],
            fixIssue: 42,
            output: 'health check failed: 503',
          }),
        ],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const log = await screen.findByRole('list', { name: 'Mission log' });
    await userEvent.click(within(log).getByRole('button', { name: /#2 Rolled/u }));
    const rolled = screen.getByRole('dialog', { name: 'pocket-home #2' });
    expect(within(rolled).getByText('Rolled back')).toBeDefined();
    expect(within(rolled).getByText('home-server-v0.9.1')).toBeDefined();
    expect(
      within(rolled).getByText('Fix issue #42; the planet is paused until it is closed.'),
    ).toBeDefined();
    expect(within(rolled).getByText('health check failed: 503')).toBeDefined();
    expect(within(rolled).getByText(/ran 30 min/u)).toBeDefined();
    expect(within(rolled).queryByRole('button', { name: 'Deploy' })).toBeNull();
    await userEvent.click(within(rolled).getByRole('button', { name: 'Close' }));

    await userEvent.click(within(log).getByRole('button', { name: /#1 Waits/u }));
    const waits = screen.getByRole('dialog', { name: 'pocket-home #1' });
    expect(within(waits).getByText('Merged, waiting for you to deploy')).toBeDefined();
    expect(within(waits).getByText('Merged #12; waits for the deploy.')).toBeDefined();
    expect(
      within(waits).getByText('home-server-v0.10.0 holds a database migration.'),
    ).toBeDefined();
    expect(within(waits).getByRole('link', { name: 'Pull request #12' })).toBeDefined();
    await userEvent.click(within(waits).getByRole('button', { name: 'Deploy' }));
    await waitFor(() => expect(fake.calls.missionRequests).toEqual(['deploy w']));
  });

  it('shows how each release of a mission with several releases ended (issue 144)', async () => {
    const fake = fakeClient({
      missions: {
        queue: [],
        log: [
          mission({
            id: 'r',
            state: 'rolled-back',
            finishedAt: Date.now(),
            issue: { number: 1, title: 'Two', url: 'http://g/1' },
            versions: ['app-v0.3.1', 'web-v0.1.1'],
            releases: [
              { tag: 'app-v0.3.1', outcome: 'deployed' },
              { tag: 'web-v0.1.1', outcome: 'rolled-back' },
            ],
          }),
          mission({
            id: 'd',
            state: 'deployed',
            finishedAt: Date.now(),
            issue: { number: 2, title: 'Both', url: 'http://g/2' },
            versions: ['app-v0.3.0', 'web-v0.1.0'],
            releases: [
              { tag: 'app-v0.3.0', outcome: 'deployed' },
              { tag: 'web-v0.1.0', outcome: 'deployed' },
            ],
          }),
        ],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const log = await screen.findByRole('list', { name: 'Mission log' });
    expect(within(log).getByText('Deployed app-v0.3.0, web-v0.1.0')).toBeDefined();
    await userEvent.click(within(log).getByRole('button', { name: /#1 Two/u }));
    const sheet = screen.getByRole('dialog', { name: 'pocket-home #1' });
    expect(within(sheet).getByText('app-v0.3.1 deployed, web-v0.1.1 rolled back')).toBeDefined();
  });
});

describe('Autopilot in Mission Control (spec 038)', () => {
  const night = {
    window: '2026-11-27',
    triaged: true,
    triage: [
      {
        planet: 'pocket-lens',
        verdicts: [
          {
            number: 40,
            title: 'Albums of albums',
            url: 'http://gitea.test/40',
            verdict: 'full-flight' as const,
            reason: 'A new screen.',
          },
          {
            number: 41,
            title: 'Wrong plural',
            url: 'http://gitea.test/41',
            verdict: 'hop' as const,
            reason: 'One string.',
          },
        ],
      },
      { planet: 'pocket-coach', verdicts: [], skipped: 'Pi is not set up.' },
    ],
    sent: [
      {
        id: 'a1',
        planet: 'pocket-lens',
        issue: { number: 41, title: 'Wrong plural', url: 'http://gitea.test/41' },
        state: 'deployed' as const,
      },
    ],
    stopped: 'two missions in a row failed.',
  };

  it('shows the window, the planets, the triage and what it sent, and marks its missions', async () => {
    const fake = fakeClient({
      missions: {
        queue: [],
        log: [mission({ id: 'a1', state: 'deployed', autopilot: true, finishedAt: Date.now() })],
        newCount: 0,
      },
      autopilot: {
        settings: { enabled: true, start: '23:00', end: '07:00', budget: 5 },
        open: false,
        planets: ['pocket-lens'],
        night,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const row = await screen.findByRole('button', { name: /^Autopilot/u });
    expect(within(row).getByText('on · 23:00–07:00 · last window 1/5 sent')).toBeDefined();
    const log = screen.getByRole('list', { name: 'Mission log' });
    expect(within(log).getByText('Autopilot')).toBeDefined();
    // The triage waits in the sheet.
    expect(screen.queryByRole('list', { name: 'Ready for your grilling' })).toBeNull();
    await userEvent.click(row);
    const section = screen.getByRole('dialog', { name: 'Autopilot' });
    expect(
      await within(section).findByText(
        'Window 23:00–07:00, closed now. At autopilot: pocket-lens.',
      ),
    ).toBeDefined();
    expect(within(section).getByText('Stopped: two missions in a row failed.')).toBeDefined();
    expect(
      within(section).getByText('Triage of pocket-coach skipped: Pi is not set up.'),
    ).toBeDefined();
    const grilling = within(section).getByRole('list', { name: 'Ready for your grilling' });
    expect(within(grilling).getByText('pocket-lens #40 Albums of albums')).toBeDefined();
    expect(within(grilling).getByText('A new screen.')).toBeDefined();
    const sent = within(section).getByRole('list', { name: 'Sent by Autopilot' });
    expect(within(sent).getByText('Deployed')).toBeDefined();
  });

  it('says how many it sent this window while the window is open, and when it is off', async () => {
    const fake = fakeClient({
      autopilot: {
        settings: { enabled: false, start: '23:00', end: '07:00', budget: 5 },
        open: true,
        planets: [],
        night,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const row = await screen.findByRole('button', { name: /^Autopilot/u });
    expect(within(row).getByText('off · 23:00–07:00 · 1/5 sent')).toBeDefined();
  });

  it('switches Autopilot off at once, and saves the window and budget', async () => {
    const fake = fakeClient();
    renderApp({ client: fake.client, path: '/missions' });
    await userEvent.click(await screen.findByRole('button', { name: /^Autopilot/u }));
    const section = screen.getByRole('dialog', { name: 'Autopilot' });

    await userEvent.click(await within(section).findByRole('switch', { name: /Autopilot/u }));
    await waitFor(() =>
      expect(fake.calls.autopilotSettings).toEqual([
        { enabled: false, start: '23:00', end: '07:00', budget: 5 },
      ]),
    );

    // Time fields, so a phone offers a time picker rather than a number pad without a colon.
    const opens = within(section).getByLabelText('Window opens');
    expect(opens.getAttribute('type')).toBe('time');
    expect(within(section).getByLabelText('Window closes').getAttribute('type')).toBe('time');
    await userEvent.clear(opens);
    await userEvent.type(opens, '22:30');
    await userEvent.click(within(section).getByRole('button', { name: 'Save window and budget' }));

    await waitFor(() =>
      expect(fake.calls.autopilotSettings.at(-1)).toEqual({
        enabled: false,
        start: '22:30',
        end: '07:00',
        budget: 5,
      }),
    );
  });
});
