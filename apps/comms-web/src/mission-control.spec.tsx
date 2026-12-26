import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { RequestError, type MissionView } from './comms-client.js';
import { fakeClient, renderApp } from './testing.js';

const DAY = 24 * 3_600_000;

const mission = (overrides: Partial<MissionView> & Pick<MissionView, 'id'>): MissionView => ({
  planet: 'pocket-home',
  issue: { number: 7, title: 'Fix the header', url: 'http://gitea.test/7' },
  lane: 'hop',
  state: 'queued',
  sentAt: Date.now() - 3_600_000,
  ...overrides,
});

const issue = (number: number, title: string) => ({ number, title, url: `http://g/${number}` });

/** The names of the page's sections, in their order. */
const sectionOrder = () =>
  screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'));

describe('Mission Control (spec 035)', () => {
  it("opens a mission's Details from its link, and drops the link on Close (spec 069)", async () => {
    const missions = {
      queue: [mission({ id: 'q1', issue: issue(5, 'Queued one') })],
      log: [],
      newCount: 0,
    };
    const { router } = renderApp({
      client: fakeClient({ missions }).client,
      path: '/missions?mission=q1',
    });

    const sheet = await screen.findByRole('dialog', { name: 'pocket-home #5' });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(router.state.location.search).toEqual({});
  });

  it('opens Mission Control without a sheet for a mission it does not know (spec 069)', async () => {
    renderApp({
      client: fakeClient({ missions: { queue: [mission({ id: 'q1' })], log: [], newCount: 0 } })
        .client,
      path: '/missions?mission=unknown',
    });

    await screen.findByRole('region', { name: 'Now' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('counts the new missions on the start screen and opens Mission Control', async () => {
    const { router } = renderApp({
      client: fakeClient({ missions: { queue: [], log: [], newCount: 3 } }).client,
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Menu, 3 new missions' }));
    await userEvent.click(await screen.findByRole('link', { name: /^Mission Control/u }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/missions'));
  });

  it('orders the page by what needs the owner: Needs you, Now, Today (issue 160)', async () => {
    const now = Date.now();
    const fake = fakeClient({
      missions: {
        running: mission({
          id: 'r',
          state: 'working',
          autopilot: true,
          startedAt: now - 34 * 60_000,
          issue: issue(46, 'Show ingest errors'),
          planet: 'pocket-lens',
        }),
        queue: [mission({ id: 'q', issue: issue(8, 'Albums') })],
        log: [
          mission({
            id: 'm',
            state: 'deployed',
            isNew: true,
            autopilot: true,
            issue: issue(5, 'Search'),
            finishedAt: now - 60_000,
            versions: ['home-v0.7.0'],
            outcome: 'Added search and merged #12.',
          }),
          mission({
            id: 'w',
            state: 'awaiting-deploy',
            finishedAt: now - 2 * DAY,
            issue: issue(1, 'Back up only for a migration'),
            reason: 'home-v0.5.0 holds a database migration.',
          }),
        ],
        newCount: 1,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    await screen.findByRole('region', { name: 'Needs you' });
    expect(sectionOrder()).toEqual(['Needs you', 'Now', 'Today']);

    // A mission that waits for the owner, however old, is a card with its reason and action.
    const needs = screen.getByRole('region', { name: 'Needs you' });
    expect(within(needs).getByText('Back up only for a migration')).toBeDefined();
    expect(
      within(needs).getByText('home-v0.5.0 holds a database migration. It waits for your Deploy.'),
    ).toBeDefined();
    expect(within(needs).getByRole('button', { name: 'Deploy' })).toBeDefined();

    // The running mission is a card; the queue are rows.
    const running = screen.getByRole('region', { name: 'Now' });
    expect(within(running).getByText('lens #46')).toBeDefined();
    expect(within(running).getByText('Show ingest errors')).toBeDefined();
    expect(within(running).getByText('Working')).toBeDefined();
    expect(within(running).getByText('34m')).toBeDefined();
    const queue = within(running).getByRole('list', { name: 'Mission queue' });
    expect(within(queue).getByRole('button', { name: 'Albums' })).toBeDefined();

    // Today's log as two-line rows: the planet without "pocket-", the state, new and Autopilot.
    const log = screen.getByRole('list', { name: 'Mission log' });
    const row = within(log).getByRole('button', { name: 'Search' });
    expect(within(row).getByText('home #5')).toBeDefined();
    expect(within(row).getByText('deployed home-v0.7.0')).toBeDefined();
    expect(within(row).getByText('new')).toBeDefined();
    expect(within(row).getByText('autopilot')).toBeDefined();
    expect(within(row).getByText('1m')).toBeDefined();
    // The mission that needs the owner is not repeated in the log.
    expect(within(log).queryByRole('button', { name: 'Back up only for a migration' })).toBeNull();
    // The details wait in the sheet.
    expect(within(log).queryByText('Added search and merged #12.')).toBeNull();
    await waitFor(() => expect(fake.calls.missionsSeen).toBe(1));
  });

  it('says so in one line when nothing waits, nothing runs and nothing finished today', async () => {
    const fake = fakeClient({
      missions: {
        queue: [],
        log: [mission({ id: 'o', state: 'deployed', finishedAt: Date.now() - 3 * DAY })],
        newCount: 0,
      },
      autopilot: {
        settings: { enabled: true, start: '21:00', end: '05:00', budget: 2 },
        open: false,
        planets: [],
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    expect(await screen.findByText('Nothing waits for you.')).toBeDefined();
    expect(await screen.findByText('No mission runs. Autopilot starts at 21:00.')).toBeDefined();
    expect(screen.getByText('Nothing finished today.')).toBeDefined();
  });

  it('names no Autopilot start in the empty Now while Autopilot is off', async () => {
    const fake = fakeClient({
      autopilot: {
        settings: { enabled: false, start: '21:00', end: '05:00', budget: 2 },
        open: false,
        planets: [],
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    await screen.findByRole('button', { name: 'Autopilot off' });
    expect(screen.getByText('No mission runs.')).toBeDefined();
  });

  it('puts every mission that needs the owner in Needs you, with why it waits', async () => {
    const fake = fakeClient({
      missions: {
        running: mission({ id: 'r', state: 'waiting', agent: 'fix-7', issue: issue(7, 'G') }),
        queue: [],
        log: [
          mission({
            id: 'd',
            state: 'down',
            pausing: true,
            issue: issue(2, 'B'),
            versions: ['home-v0.2.0'],
          }),
          mission({
            id: 'l',
            state: 'deploy-lost',
            planet: 'pocket-lens',
            pausing: true,
            fixIssue: 11,
            issue: issue(3, 'C'),
            releases: [{ tag: 'lens-v0.3.0', outcome: 'deploy-lost' }],
          }),
          mission({
            id: 'p',
            state: 'rolled-back',
            planet: 'pocket-comms',
            pausing: true,
            fixIssue: 9,
            issue: issue(4, 'D'),
          }),
          mission({ id: 'f', state: 'deployed', issue: issue(6, 'F') }),
        ],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const needs = await screen.findByRole('region', { name: 'Needs you' });
    expect(within(needs).getAllByRole('button', { name: 'Details' })).toHaveLength(4);
    // A waiting mission still runs, so Now shows it too.
    expect(
      within(screen.getByRole('region', { name: 'Now' })).getByText('Waiting on you'),
    ).toBeDefined();
    expect(within(needs).getByText('Its agent asks you questions; the queue waits.')).toBeDefined();
    expect(within(needs).getByRole('link', { name: 'Answer' }).getAttribute('href')).toBe(
      '/agents/fix-7',
    );
    expect(
      within(needs).getByText('The deploy of home-v0.2.0 is down; the planet is paused.'),
    ).toBeDefined();
    expect(
      within(needs).getByText(
        'The deploy of lens-v0.3.0 was lost; the planet is paused until fix issue #11 is closed.',
      ),
    ).toBeDefined();
    expect(
      within(needs).getByText('Rolled back; the planet is paused until fix issue #9 is closed.'),
    ).toBeDefined();

    await userEvent.click(within(needs).getAllByRole('button', { name: 'Details' })[1] as Element);
    expect(screen.getByRole('dialog', { name: 'pocket-home #2' })).toBeDefined();
  });

  it('resumes a pausing planet from its card, and logs a failed deploy that no longer pauses (issue 162)', async () => {
    const now = Date.now();
    const fake = fakeClient({
      missions: {
        queue: [],
        log: [
          mission({
            id: 'p',
            state: 'rolled-back',
            planet: 'pocket-lens',
            pausing: true,
            fixIssue: 42,
            finishedAt: now,
            issue: issue(39, 'Paused'),
          }),
          mission({
            id: 'o',
            state: 'rolled-back',
            planet: 'pocket-comms',
            fixIssue: 140,
            finishedAt: now,
            issue: issue(137, 'Old rollback'),
          }),
        ],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const needs = await screen.findByRole('region', { name: 'Needs you' });
    expect(within(needs).getByText('Paused')).toBeDefined();
    expect(within(needs).queryByText('Old rollback')).toBeNull();
    const log = screen.getByRole('list', { name: 'Mission log' });
    expect(within(log).getByRole('button', { name: 'Old rollback' })).toBeDefined();

    await userEvent.click(within(needs).getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(fake.calls.missionRequests).toEqual(['resume planet pocket-lens']));

    await userEvent.click(within(log).getByRole('button', { name: 'Old rollback' }));
    const old = screen.getByRole('dialog', { name: 'pocket-comms #137' });
    expect(within(old).queryByText('Needs you')).toBeNull();
    expect(within(old).getByText('Fix issue #140.')).toBeDefined();
  });

  it('says why a deploy failed on its card, and resumes from its Details too', async () => {
    const fake = fakeClient({
      missions: {
        queue: [],
        log: [
          mission({
            id: 'b',
            state: 'failed',
            planet: 'pocket-learning',
            pausing: true,
            fixIssue: 124,
            versions: ['learning-v0.35.2'],
            reason: 'The deploy of learning-v0.35.2 failed before it deployed anything.',
            output: [
              '{"app":"pocket-learning","ready":true}',
              'Deploying pocket-learning: POCKET_LEARNING_VERSION 0.35.0 -> 0.35.2.',
              'Backing up first (scripts/backup.sh).',
              'Backup disk /Volumes/Ultra Touch is not mounted.',
              'The backup failed; nothing was deployed.',
              '',
            ].join('\n'),
            issue: issue(116, 'Backup'),
          }),
        ],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const needs = await screen.findByRole('region', { name: 'Needs you' });
    expect(
      within(needs).getByText(
        'Backup disk /Volumes/Ultra Touch is not mounted. The backup failed; nothing was deployed.',
      ),
    ).toBeDefined();

    await userEvent.click(within(needs).getByRole('button', { name: 'Details' }));
    const sheet = screen.getByRole('dialog', { name: 'pocket-learning #116' });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Resume' }));
    await waitFor(() =>
      expect(fake.calls.missionRequests).toEqual(['resume planet pocket-learning']),
    );
  });

  it("shows only today's log, and the whole log on Show the whole log", async () => {
    const now = Date.now();
    const fake = fakeClient({
      missions: {
        queue: [],
        log: [
          mission({ id: 't', state: 'deployed', finishedAt: now, issue: issue(1, 'Today') }),
          ...Array.from({ length: 3 }, (_, index) =>
            mission({
              id: `o${index}`,
              state: 'failed',
              finishedAt: now - (index + 2) * DAY,
              issue: issue(index + 2, `Older ${index + 2}`),
            }),
          ),
        ],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const log = await screen.findByRole('list', { name: 'Mission log' });
    expect(
      within(log)
        .getAllByRole('button')
        .map((row) => row.textContent),
    ).toHaveLength(1);
    expect(within(log).getByRole('button', { name: 'Today' })).toBeDefined();
    await userEvent.click(screen.getByRole('button', { name: 'Show the whole log' }));
    expect(within(log).getAllByRole('button')).toHaveLength(4);
    expect(within(log).getAllByText('failed')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Show the whole log' })).toBeNull();
  });

  it('offers no Show the whole log when the log holds only today', async () => {
    const fake = fakeClient({
      missions: {
        queue: [],
        log: [mission({ id: 't', state: 'deployed', finishedAt: Date.now() })],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    await screen.findByRole('list', { name: 'Mission log' });
    expect(screen.queryByRole('button', { name: 'Show the whole log' })).toBeNull();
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
        queue: [mission({ id: 'q', issue: issue(8, 'Albums') })],
        log: [],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const running = await screen.findByRole('region', { name: 'Now' });
    await userEvent.click(within(running).getByRole('button', { name: 'Details' }));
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
    await userEvent.click(within(queue).getByRole('button', { name: 'Albums' }));
    const queued = screen.getByRole('dialog', { name: 'pocket-home #8' });
    await userEvent.click(within(queued).getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(fake.calls.missionRequests).toEqual(['resume r', 'abort r', 'remove q']),
    );
  });

  it('moves a queued mission in the mission queue from its Details', async () => {
    const fake = fakeClient({
      missions: {
        queue: [
          mission({ id: 'a', issue: issue(1, 'Albums') }),
          mission({ id: 'b', issue: issue(2, 'Badges') }),
          mission({ id: 'c', issue: issue(3, 'Covers') }),
        ],
        log: [],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });
    const queue = await screen.findByRole('list', { name: 'Mission queue' });
    await userEvent.click(within(queue).getByRole('button', { name: 'Covers' }));
    const sheet = screen.getByRole('dialog', { name: 'pocket-home #3' });
    const button = (name: string) => within(sheet).getByRole<HTMLButtonElement>('button', { name });
    expect(within(sheet).getByText('Place 3 of 3 in the mission queue')).toBeDefined();
    expect(button('Move down').disabled).toBe(true);

    await userEvent.click(button('Move up'));
    expect(await within(sheet).findByText('Place 2 of 3 in the mission queue')).toBeDefined();
    await waitFor(() => expect(button('Move up').disabled).toBe(false));
    await userEvent.click(button('Move up'));
    expect(await within(sheet).findByText('Place 1 of 3 in the mission queue')).toBeDefined();
    expect(button('Move up').disabled).toBe(true);
    await waitFor(() => expect(button('Move down').disabled).toBe(false));
    await userEvent.click(button('Move down'));

    await waitFor(() =>
      expect(fake.calls.missionRequests).toEqual([
        'reorder a,c,b',
        'reorder c,a,b',
        'reorder a,c,b',
      ]),
    );
  });

  it('says why a move was refused, and reads the mission queue again', async () => {
    const [a, b] = [
      mission({ id: 'a', issue: issue(1, 'Albums') }),
      mission({ id: 'b', issue: issue(2, 'Badges') }),
    ];
    const c = mission({ id: 'c', issue: issue(3, 'Covers') });
    const fake = fakeClient({ missions: { queue: [a, b], log: [], newCount: 0 } });
    renderApp({ client: fake.client, path: '/missions' });
    const queue = await screen.findByRole('list', { name: 'Mission queue' });
    await userEvent.click(within(queue).getByRole('button', { name: 'Badges' }));
    const sheet = screen.getByRole('dialog', { name: 'pocket-home #2' });

    fake.state.missions = { queue: [a, b, c], log: [], newCount: 0 };
    await userEvent.click(within(sheet).getByRole('button', { name: 'Move up' }));

    expect(await within(sheet).findByText('The mission queue changed.')).toBeDefined();
    expect(await within(sheet).findByText('Place 2 of 3 in the mission queue')).toBeDefined();
  });

  it('offers no move to the only queued mission', async () => {
    const fake = fakeClient({
      missions: { queue: [mission({ id: 'a' })], log: [], newCount: 0 },
    });
    renderApp({ client: fake.client, path: '/missions' });
    const queue = await screen.findByRole('list', { name: 'Mission queue' });
    await userEvent.click(within(queue).getByRole('button', { name: 'Fix the header' }));
    expect(screen.getByRole('dialog', { name: 'pocket-home #7' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Move up' })).toBeNull();
  });

  it("shows each mission's model, and changes a queued one's in its Details (spec 072)", async () => {
    const fake = fakeClient({
      missions: {
        running: mission({ id: 'r', state: 'working', model: 'opus' }),
        queue: [
          mission({ id: 'q', issue: issue(8, 'Albums') }),
          mission({ id: 'd', issue: issue(9, 'Photos'), model: 'fable' }),
        ],
        log: [
          mission({
            id: 'l',
            issue: issue(6, 'Footer'),
            state: 'merged',
            finishedAt: Date.now(),
            model: 'haiku',
          }),
        ],
        newCount: 0,
      },
    });
    fake.state.modelSettings = {
      ...fake.state.modelSettings,
      missions: { ...fake.state.modelSettings.missions, default: 'sonnet' },
    };
    renderApp({ client: fake.client, path: '/missions' });

    const queue = await screen.findByRole('list', { name: 'Mission queue' });
    expect(await within(queue).findByText('Default · Sonnet')).toBeDefined();
    expect(within(queue).getByText('Fable')).toBeDefined();
    expect(within(screen.getByRole('region', { name: 'Now' })).getByText('Opus')).toBeDefined();
    expect(
      within(screen.getByRole('list', { name: 'Mission log' })).getByText('Haiku'),
    ).toBeDefined();

    await userEvent.click(within(queue).getByRole('button', { name: 'Albums' }));
    const sheet = screen.getByRole('dialog', { name: 'pocket-home #8' });
    const model = within(sheet).getByRole('combobox', { name: 'Model' }) as HTMLSelectElement;
    expect(model.value).toBe('');
    await userEvent.selectOptions(model, 'haiku');
    await waitFor(() => expect(fake.calls.missionRequests).toEqual(['model q haiku']));
    await waitFor(() => expect(model.value).toBe('haiku'));

    fake.state.missionModelFailure = new RequestError('The mission has started.', 409);
    await userEvent.selectOptions(model, 'opus');
    expect(await within(sheet).findByText('The mission has started.')).toBeDefined();
    await waitFor(() => expect(model.value).toBe('haiku'));
  });

  it('offers no model change for a running mission (spec 072)', async () => {
    const fake = fakeClient({
      missions: {
        running: mission({ id: 'r', state: 'working', model: 'opus' }),
        queue: [],
        log: [],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const running = await screen.findByRole('region', { name: 'Now' });
    await userEvent.click(within(running).getByRole('button', { name: 'Details' }));
    const sheet = screen.getByRole('dialog', { name: 'pocket-home #7' });
    expect(within(sheet).queryByRole('combobox', { name: 'Model' })).toBeNull();
    expect(within(sheet).getByText('Opus')).toBeDefined();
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

    const running = await screen.findByRole('region', { name: 'Now' });
    await userEvent.click(within(running).getByRole('button', { name: 'Details' }));
    const sheet = screen.getByRole('dialog', { name: 'pocket-home #7' });
    expect(within(sheet).getByText('Deploying')).toBeDefined();
    expect(within(sheet).queryByRole('button', { name: 'Abort' })).toBeNull();
  });

  it('keeps a mission a release cut elsewhere ended out of Needs you, with its version (spec 046)', async () => {
    const fake = fakeClient({
      missions: {
        queue: [],
        log: [
          mission({
            id: 'x',
            state: 'released',
            finishedAt: Date.now(),
            issue: issue(1, 'Shipped elsewhere'),
            versions: ['home-v0.14.0'],
            reason: 'It shipped in home-v0.14.0, a release Mission Control did not cut.',
          }),
        ],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const log = await screen.findByRole('list', { name: 'Mission log' });
    const needs = screen.getByRole('region', { name: 'Needs you' });
    expect(within(needs).getByText('Nothing waits for you.')).toBeDefined();
    await userEvent.click(within(log).getByText('Shipped elsewhere'));
    const sheet = screen.getByRole('dialog', { name: 'pocket-home #1' });
    expect(within(sheet).getByText('Merged, released elsewhere')).toBeDefined();
    expect(within(sheet).getByText('home-v0.14.0')).toBeDefined();
    expect(within(sheet).queryByRole('button', { name: 'Deploy' })).toBeNull();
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
            issue: issue(1, 'Waits'),
            outcome: 'Merged #12; waits for the deploy.',
            reason: 'home-server-v0.10.0 holds a database migration.',
            pullRequest: { number: 12, url: 'http://g/pulls/12' },
          }),
          mission({
            id: 'r',
            state: 'rolled-back',
            finishedAt: now,
            startedAt: now - 30 * 60_000,
            issue: issue(2, 'Rolled'),
            versions: ['home-server-v0.9.1'],
            fixIssue: 42,
            pausing: true,
            output: 'health check failed: 503',
          }),
        ],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const needs = await screen.findByRole('region', { name: 'Needs you' });
    const [waitsDetails, rolledDetails] = within(needs).getAllByRole('button', { name: 'Details' });
    await userEvent.click(rolledDetails as Element);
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

    await userEvent.click(waitsDetails as Element);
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

  it('links the failed master CI run of a waiting mission, on its card and in its sheet (spec 040)', async () => {
    const run = 'http://g/owner/app/actions/runs/1689';
    const fake = fakeClient({
      missions: {
        queue: [],
        log: [
          mission({
            id: 'w',
            state: 'awaiting-deploy',
            issue: issue(1, 'Waits'),
            reason: 'master CI failed on c1.',
            ciRun: run,
          }),
        ],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const needs = await screen.findByRole('region', { name: 'Needs you' });
    expect(
      within(needs).getByText('master CI failed on c1. It waits for your Deploy.'),
    ).toBeDefined();
    expect(within(needs).getByRole('link', { name: 'Master CI run' }).getAttribute('href')).toBe(
      run,
    );
    await userEvent.click(within(needs).getByRole('button', { name: 'Details' }));
    const sheet = screen.getByRole('dialog', { name: 'pocket-home #1' });
    expect(within(sheet).getByRole('link', { name: 'Master CI run' }).getAttribute('href')).toBe(
      run,
    );
  });

  it('deploys a waiting mission from its card; one that ships with its Deploy does not need the owner', async () => {
    const fake = fakeClient({
      missions: {
        queue: [],
        log: [
          mission({ id: 'w', state: 'awaiting-deploy', issue: issue(1, 'Waits') }),
          mission({
            id: 'x',
            state: 'awaiting-deploy',
            deployWith: 'w',
            finishedAt: Date.now(),
            issue: issue(2, 'With'),
            reason: 'It merged while an earlier change of pocket-home was not deployed yet.',
          }),
        ],
        newCount: 0,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const needs = await screen.findByRole('region', { name: 'Needs you' });
    expect(
      within(needs).getByText('A breaking change or migration waits for your Deploy.'),
    ).toBeDefined();
    expect(within(needs).queryByText('With')).toBeNull();
    expect(within(needs).getAllByRole('button', { name: 'Deploy' })).toHaveLength(1);
    await userEvent.click(within(needs).getByRole('button', { name: 'Deploy' }));
    await waitFor(() => expect(fake.calls.missionRequests).toEqual(['deploy w']));

    const log = screen.getByRole('list', { name: 'Mission log' });
    const row = within(log).getByRole('button', { name: 'With' });
    expect(within(row).getByText('merged, ships with another deploy')).toBeDefined();
    await userEvent.click(row);
    const sheet = screen.getByRole('dialog', { name: 'pocket-home #2' });
    expect(within(sheet).queryByText('Needs you')).toBeNull();
    expect(within(sheet).queryByText('Merged, waiting for you to deploy')).toBeNull();
    expect(within(sheet).getByText('Merged, ships with another Deploy')).toBeDefined();
    expect(
      within(sheet).getByText(
        'It ships with the Deploy of home #1. You do not need to do anything.',
      ),
    ).toBeDefined();
  });

  it('shows how each release of a mission with several releases ended (issue 144)', async () => {
    const fake = fakeClient({
      missions: {
        queue: [],
        log: [
          mission({
            id: 'r',
            state: 'failed',
            finishedAt: Date.now(),
            issue: issue(1, 'Two'),
            versions: ['app-v0.3.1', 'web-v0.1.1'],
            releases: [
              { tag: 'app-v0.3.1', outcome: 'deployed' },
              { tag: 'web-v0.1.1', outcome: 'failed' },
            ],
          }),
          mission({
            id: 'd',
            state: 'deployed',
            finishedAt: Date.now(),
            issue: issue(2, 'Both'),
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
    expect(within(log).getByText('deployed app-v0.3.0, web-v0.1.0')).toBeDefined();
    await userEvent.click(within(log).getByRole('button', { name: 'Two' }));
    const sheet = screen.getByRole('dialog', { name: 'pocket-home #1' });
    expect(within(sheet).getByText('app-v0.3.1 deployed, web-v0.1.1 failed')).toBeDefined();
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

  it('opens the window, the planets, the triage and what it sent from the header chip', async () => {
    const fake = fakeClient({
      missions: { queue: [], log: [], newCount: 0 },
      autopilot: {
        settings: { enabled: true, start: '23:00', end: '07:00', budget: 5 },
        open: false,
        planets: ['pocket-lens'],
        night,
      },
    });
    renderApp({ client: fake.client, path: '/missions' });

    const chip = await screen.findByRole('button', { name: 'Autopilot on' });
    // No Autopilot line in the page body, and the triage waits in the sheet.
    expect(screen.queryByRole('list', { name: 'Autopilot' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Ready for your grilling' })).toBeNull();
    await userEvent.click(chip);
    const section = screen.getByRole('dialog', { name: 'Autopilot' });
    expect(within(section).getByText('on · 23:00–07:00 · last window 1/5 sent')).toBeDefined();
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

    await userEvent.click(await screen.findByRole('button', { name: 'Autopilot off' }));
    const section = screen.getByRole('dialog', { name: 'Autopilot' });
    expect(within(section).getByText('off · 23:00–07:00 · 1/5 sent')).toBeDefined();
  });

  it('switches Autopilot off at once, and saves the window and budget', async () => {
    const fake = fakeClient();
    renderApp({ client: fake.client, path: '/missions' });
    await userEvent.click(await screen.findByRole('button', { name: 'Autopilot on' }));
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
