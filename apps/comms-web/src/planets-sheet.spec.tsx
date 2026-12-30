import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import {
  RequestError,
  type IssueListView,
  type IssueView,
  type MissionView,
} from './comms-client.js';
import { fakeAgent, fakeClient, renderApp } from './testing.js';

const issue = (overrides: Partial<IssueView> & Pick<IssueView, 'number'>): IssueView => ({
  title: `Issue ${overrides.number}`,
  labels: [],
  updatedAt: Date.now() - 3_600_000,
  url: `http://gitea.test/smotastic/beta/issues/${overrides.number}`,
  branch: `feat/${overrides.number}-issue`,
  work: [],
  inProgress: false,
  ...overrides,
});

const listed = (...issues: ReadonlyArray<IssueView>): IssueListView => ({
  _tag: 'Listed',
  repository: {
    forge: 'gitea',
    owner: 'smotastic',
    name: 'beta',
    url: 'http://gitea.test/smotastic/beta',
  },
  issues,
});

const planets = [
  { name: 'alpha', open: true },
  { name: 'beta', open: false },
];

const waiting = fakeAgent({
  ref: 'uhura',
  name: 'uhura',
  paneId: 'w1:p1',
  planet: 'alpha',
  status: 'blocked',
  needsYou: true,
});
const working = fakeAgent({ ref: 'kirk', paneId: 'w1:p2', planet: 'alpha', status: 'working' });
const overview = {
  needsYou: [waiting],
  groups: [{ key: '/alpha/.git', name: 'alpha', agents: [working] }],
};

const betaIssues = listed(
  issue({ number: 8, title: 'feat: issue list', labels: ['enhancement', 'ui'] }),
  issue({
    number: 7,
    title: 'Login breaks',
    work: [
      {
        branch: 'fix/7-login',
        agents: [{ ref: 'beta-7', status: 'working' }],
      },
    ],
    inProgress: true,
  }),
  issue({ number: 3, title: 'Dark mode' }),
);

const open = (extra: Parameters<typeof fakeClient>[0] = {}) => {
  const fake = fakeClient({
    overview,
    planets,
    issues: new Map([['beta', betaIssues]]),
    ...extra,
  });
  const rendered = renderApp({ client: fake.client });
  return { ...fake, ...rendered };
};

const openSheet = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Planets' }));
  return screen.getByRole('dialog', { name: 'Planets' });
};

const entry = (sheet: HTMLElement, planet: string) =>
  within(sheet).getByRole('button', { name: new RegExp(`^${planet} `, 'u') });

describe('the planets sheet', () => {
  it('opens from the top bar and lists every planet with its agents and issues', async () => {
    open();
    const sheet = await openSheet();

    expect(await within(sheet).findByRole('button', { name: 'beta No agents · 3 issues' })).toBe(
      entry(sheet, 'beta'),
    );
    expect(entry(sheet, 'alpha').textContent).toContain('2 agents · 1 needs you');
    expect(entry(sheet, 'alpha').getAttribute('aria-expanded')).toBe('false');
    expect(entry(sheet, 'beta').getAttribute('aria-expanded')).toBe('false');
  });

  it("counts each planet's missions by kind, and nothing for none (spec 069)", async () => {
    const mission = (id: string, overrides: Partial<MissionView> = {}): MissionView => ({
      id,
      planet: 'beta',
      issue: { number: 1, title: 'A', url: 'http://g/1' },
      lane: 'hop',
      state: 'queued',
      sentAt: 0,
      ...overrides,
    });
    open({
      missions: {
        running: mission('r', { state: 'working' }),
        queue: [mission('q1'), mission('q2')],
        log: [mission('d', { state: 'awaiting-deploy', finishedAt: 1 })],
        newCount: 0,
      },
    });
    const sheet = await openSheet();

    await waitFor(() =>
      expect(entry(sheet, 'beta').textContent).toContain(
        '1 on a mission · 2 queued · 1 mission needs you',
      ),
    );
    expect(entry(sheet, 'alpha').textContent).not.toContain('mission');
    expect(entry(sheet, 'alpha').textContent).not.toContain('queued');
  });

  it('shows no issue count for a planet without a Gitea remote', async () => {
    open();
    const sheet = await openSheet();
    await within(sheet).findByRole('button', { name: /^beta .*3 issues/u });
    expect(entry(sheet, 'alpha').textContent).not.toContain('issue');
  });

  it('opens one planet at a time, below its entry', async () => {
    open();
    const sheet = await openSheet();

    await userEvent.click(entry(sheet, 'beta'));
    const panel = await within(sheet).findByRole('group', { name: /^beta /u });
    expect(
      within(panel)
        .getAllByRole('article')
        .map((card) => card.getAttribute('aria-labelledby') && card.textContent),
    ).toEqual([
      expect.stringMatching(/^#7 Login breaks/u),
      expect.stringMatching(/^#8 feat: issue list/u),
      expect.stringMatching(/^#3 Dark mode/u),
    ]);
    // The planet's page and New task come first in the panel, before the issues.
    const page = within(panel).getByRole('link', { name: 'Planet page' });
    const newTask = within(panel).getByRole('button', { name: 'New task' });
    expect([...panel.querySelectorAll('a, button, article')].slice(0, 2)).toEqual([page, newTask]);

    await userEvent.click(entry(sheet, 'alpha'));
    expect(within(sheet).queryByRole('group', { name: /^beta /u })).toBeNull();
    expect(within(sheet).getByRole('group', { name: /^alpha /u })).toBeDefined();
    await userEvent.click(entry(sheet, 'alpha'));
    expect(within(sheet).queryByRole('group', { name: /^alpha /u })).toBeNull();
  });

  it('shows an issue’s labels, or the agent on it instead of Implement', async () => {
    open();
    const sheet = await openSheet();
    await userEvent.click(entry(sheet, 'beta'));

    const eight = await within(sheet).findByRole('article', { name: '#8 feat: issue list' });
    expect(eight.textContent).toContain('enhancement · ui');
    expect(within(eight).getByRole('button', { name: 'Implement #8' })).toBeDefined();
    const seven = within(sheet).getByRole('article', { name: '#7 Login breaks' });
    expect(seven.textContent).toContain('beta-7 is on it');
    expect(within(seven).queryByRole('button', { name: 'Implement #7' })).toBeNull();
  });

  it('shows the issues in progress apart, above the open ones', async () => {
    open();
    const sheet = await openSheet();
    await userEvent.click(entry(sheet, 'beta'));

    const progress = await within(sheet).findByRole('region', { name: 'In progress' });
    const others = within(sheet).getByRole('region', { name: 'Open' });
    const titles = (group: HTMLElement) =>
      within(group)
        .getAllByRole('article')
        .map(
          (card) =>
            document.getElementById(card.getAttribute('aria-labelledby') ?? '')?.textContent,
        );
    expect(within(progress).getByRole('heading', { name: 'In progress 1' })).toBeDefined();
    expect(titles(progress)).toEqual(['#7 Login breaks']);
    expect(within(others).getByRole('heading', { name: 'Open 2' })).toBeDefined();
    expect(titles(others)).toEqual(['#8 feat: issue list', '#3 Dark mode']);
  });

  it('shows the issues with a queued mission apart, without Implement or Send', async () => {
    const queued = (id: string, number: number, planet = 'beta'): MissionView => ({
      id,
      planet,
      issue: { number, title: `Issue ${number}`, url: `http://g/${number}` },
      lane: 'hop',
      state: 'queued',
      sentAt: 0,
    });
    open({
      missions: {
        queue: [queued('q1', 3), queued('q2', 8, 'alpha')],
        log: [],
        newCount: 0,
      },
    });
    const sheet = await openSheet();
    await userEvent.click(entry(sheet, 'beta'));

    const group = await within(sheet).findByRole('region', { name: 'Queued' });
    expect(within(group).getByRole('heading', { name: 'Queued 1' })).toBeDefined();
    const three = within(group).getByRole('article', { name: '#3 Dark mode' });
    expect(three.textContent).toContain('Queued for a mission');
    expect(within(three).queryByRole('button', { name: 'Implement #3' })).toBeNull();
    expect(within(three).queryByRole('button', { name: 'Send #3 on a mission' })).toBeNull();
    expect(within(three).getByRole('button', { name: 'Close #3' })).toBeDefined();
    // A mission of another planet with the same number leaves this one open.
    const others = within(sheet).getByRole('region', { name: 'Open' });
    expect(within(others).getByRole('article', { name: '#8 feat: issue list' })).toBeDefined();
  });

  it('shows no in-progress label on a card', async () => {
    open({
      issues: new Map<string, IssueListView | RequestError>([
        [
          'beta',
          listed(issue({ number: 9, labels: ['Status/In-Progress', 'ui'], inProgress: true })),
        ],
      ]),
    });
    const sheet = await openSheet();
    await userEvent.click(entry(sheet, 'beta'));

    const nine = await within(sheet).findByRole('article', { name: '#9 Issue 9' });
    expect(nine.textContent).toContain('ui');
    expect(nine.textContent).not.toContain('Status/In-Progress');
  });

  it('says what a planet without issues shows', async () => {
    open({
      issues: new Map<string, IssueListView | RequestError>([
        ['alpha', { _tag: 'ForgeNotReachable' }],
        ['beta', listed()],
      ]),
    });
    const sheet = await openSheet();

    await userEvent.click(entry(sheet, 'beta'));
    expect(await within(sheet).findByText('No open issues.')).toBeDefined();
    await userEvent.click(entry(sheet, 'alpha'));
    expect(await within(sheet).findByText(/cannot reach the forge/u)).toBeDefined();
  });

  it('says when a planet has no forge or its issues cannot be read', async () => {
    open({
      issues: new Map<string, IssueListView | RequestError>([
        ['beta', new RequestError('Gitea cannot be reached.', 503)],
      ]),
    });
    const sheet = await openSheet();

    await userEvent.click(entry(sheet, 'alpha'));
    expect(await within(sheet).findByText(/has no forge Pocket Comms can reach/u)).toBeDefined();
    const alpha = within(sheet).getByRole('group', { name: /^alpha /u });
    expect(within(alpha).getByRole('link', { name: 'Planet page' })).toBeDefined();
    await userEvent.click(entry(sheet, 'beta'));
    expect(await within(sheet).findByText('Gitea cannot be reached.')).toBeDefined();
    const panel = within(sheet).getByRole('group', { name: /^beta /u });
    expect(within(panel).getByRole('link', { name: 'Planet page' })).toBeDefined();
  });

  it('says why it lists no planets', async () => {
    const { client } = fakeClient({ overview, planets });
    renderApp({
      client: {
        ...client,
        planets: () => Promise.reject(new RequestError('The planets folder is gone.', 500)),
      },
    });
    const sheet = await openSheet();

    expect(await within(sheet).findByText('The planets folder is gone.')).toBeDefined();
  });

  it('closes with Escape, gives focus back to the Planets action and starts collapsed again', async () => {
    open();
    const sheet = await openSheet();
    await userEvent.click(entry(sheet, 'beta'));

    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('dialog', { name: 'Planets' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Planets' }));
    const again = await openSheet();
    expect(entry(again, 'beta').getAttribute('aria-expanded')).toBe('false');
  });

  it("opens a planet's page", async () => {
    const { router } = open();
    const sheet = await openSheet();
    await userEvent.click(entry(sheet, 'beta'));

    await userEvent.click(within(sheet).getByRole('link', { name: 'Planet page' }));

    expect(router.state.location.pathname).toBe('/planets/beta');
    expect(screen.queryByRole('dialog', { name: 'Planets' })).toBeNull();
  });

  it('implements an issue, then closes the sheets and opens the new agent', async () => {
    const agent = fakeAgent({ ref: 'feat-8-issue', paneId: 'wK:p1', title: 'Issue list' });
    const { router, calls } = open({
      agents: new Map([[agent.ref, agent]]),
      implemented: {
        workspace: 'wK',
        branch: 'feat/8-issue',
        path: '/w',
        agent: { ref: 'feat-8-issue', started: true, prompted: true },
      },
    });
    const sheet = await openSheet();
    await userEvent.click(entry(sheet, 'beta'));

    await userEvent.click(await within(sheet).findByRole('button', { name: 'Implement #8' }));
    const implement = screen.getByRole('dialog', { name: 'Implement #8' });
    await userEvent.click(within(implement).getByRole('button', { name: 'Start Claude' }));

    expect(calls.implemented).toEqual([['beta', 8, 'feat/8-issue']]);
    await screen.findByRole('heading', { name: 'feat-8-issue' });
    expect(router.state.location.pathname).toBe('/agents/feat-8-issue');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('starts a new task in the planet', async () => {
    const agent = fakeAgent({ ref: 'feat-x', paneId: 'wK:p1', title: 'X' });
    const { router, calls } = open({
      agents: new Map([[agent.ref, agent]]),
      created: {
        workspace: 'wK',
        branch: 'feat/x',
        path: '/w',
        agent: { ref: 'feat-x', started: true, prompted: true },
      },
    });
    const sheet = await openSheet();
    await userEvent.click(entry(sheet, 'beta'));

    await userEvent.click(within(sheet).getByRole('button', { name: 'New task' }));
    const task = screen.getByRole('dialog', { name: 'New task' });
    expect(task.textContent).toContain('beta');
    await userEvent.type(within(task).getByRole('textbox', { name: 'Task' }), 'X');
    await userEvent.click(within(task).getByRole('button', { name: 'Create' }));

    expect(calls.tasks.map((created) => created.planet)).toEqual(['beta']);
    expect(router.state.location.pathname).toBe('/agents/feat-x');
  });

  it('shows on the planet page what a start without an agent left to say', async () => {
    const { router } = open({
      created: { workspace: 'wK', branch: 'feat/x', path: '/w' },
    });
    const sheet = await openSheet();
    await userEvent.click(entry(sheet, 'beta'));
    await userEvent.click(within(sheet).getByRole('button', { name: 'New task' }));
    const task = screen.getByRole('dialog', { name: 'New task' });
    await userEvent.type(within(task).getByRole('textbox', { name: 'Task' }), 'X');
    await userEvent.click(within(task).getByRole('switch', { name: 'Start an agent' }));
    await userEvent.click(within(task).getByRole('button', { name: 'Create' }));

    expect((await screen.findByRole('status')).textContent).toContain(
      'feat/x is ready in a new worktree.',
    );
    expect(router.state.location.pathname).toBe('/planets/beta');
  });
});

describe('closing an issue from the planets sheet', () => {
  const expandBeta = async () => {
    const sheet = await openSheet();
    await userEvent.click(entry(sheet, 'beta'));
    return sheet;
  };

  it('asks in the card first, and Cancel closes nothing', async () => {
    const { calls } = open();
    const sheet = await expandBeta();
    const eight = await within(sheet).findByRole('article', { name: '#8 feat: issue list' });

    await userEvent.click(within(eight).getByRole('button', { name: 'Close #8' }));

    expect(within(eight).getByText('Close #8 on Gitea?')).toBeDefined();
    expect(within(eight).queryByText('enhancement · ui')).toBeNull();
    expect(calls.closed).toEqual([]);
    await userEvent.click(within(eight).getByRole('button', { name: 'Cancel' }));
    expect(within(eight).getByText('enhancement · ui')).toBeDefined();
    expect(calls.closed).toEqual([]);
  });

  it('closes the issue, takes it off the list and says so', async () => {
    const { calls } = open();
    const sheet = await expandBeta();
    const eight = await within(sheet).findByRole('article', { name: '#8 feat: issue list' });

    await userEvent.click(within(eight).getByRole('button', { name: 'Close #8' }));
    await userEvent.click(within(eight).getByRole('button', { name: 'Close issue' }));

    expect(calls.closed).toEqual([['beta', 8]]);
    const panel = within(sheet).getByRole('group', { name: /^beta /u });
    expect((await within(panel).findByRole('status')).textContent).toBe('#8 closed.');
    await waitFor(() =>
      expect(within(panel).queryByRole('article', { name: '#8 feat: issue list' })).toBeNull(),
    );
    expect(entry(sheet, 'beta').textContent).toContain('2 issues');
  });

  it('names the agents that keep running on the issue', async () => {
    open();
    const sheet = await expandBeta();
    const seven = await within(sheet).findByRole('article', { name: '#7 Login breaks' });

    await userEvent.click(within(seven).getByRole('button', { name: 'Close #7' }));

    expect(within(seven).getByText('Close #7 on Gitea? beta-7 keeps running.')).toBeDefined();
  });

  it('shows why closing failed and keeps the issue', async () => {
    const { state } = open();
    state.closeFailure = new RequestError('Gitea refused the token (403).', 503);
    const sheet = await expandBeta();
    const eight = await within(sheet).findByRole('article', { name: '#8 feat: issue list' });

    await userEvent.click(within(eight).getByRole('button', { name: 'Close #8' }));
    await userEvent.click(within(eight).getByRole('button', { name: 'Close issue' }));

    expect(await within(eight).findByText('Gitea refused the token (403).')).toBeDefined();
    expect(within(sheet).getByRole('article', { name: '#8 feat: issue list' })).toBe(eight);
  });

  it('asks afresh after a failed attempt was cancelled', async () => {
    const { state } = open();
    state.closeFailure = new RequestError('Gitea refused the token (403).', 503);
    const sheet = await expandBeta();
    const eight = await within(sheet).findByRole('article', { name: '#8 feat: issue list' });
    await userEvent.click(within(eight).getByRole('button', { name: 'Close #8' }));
    await userEvent.click(within(eight).getByRole('button', { name: 'Close issue' }));
    await within(eight).findByText('Gitea refused the token (403).');

    await userEvent.click(within(eight).getByRole('button', { name: 'Cancel' }));
    await userEvent.click(within(eight).getByRole('button', { name: 'Close #8' }));

    expect(within(eight).queryByText('Gitea refused the token (403).')).toBeNull();
  });

  it('forgets an open question when the planet collapses', async () => {
    open();
    const sheet = await expandBeta();
    const eight = await within(sheet).findByRole('article', { name: '#8 feat: issue list' });
    await userEvent.click(within(eight).getByRole('button', { name: 'Close #8' }));

    await userEvent.click(entry(sheet, 'beta'));
    await userEvent.click(entry(sheet, 'beta'));

    const again = await within(sheet).findByRole('article', { name: '#8 feat: issue list' });
    expect(within(again).queryByText('Close #8 on Gitea?')).toBeNull();
  });
});

describe("the planets sheet's planets and other repositories", () => {
  const preflight = (result: 'go' | 'no-go') => ({
    result,
    checks: [],
    autonomy: { chosen: 'manual' as const, effective: 'manual' as const },
    checkedAt: 1,
  });

  it('tags each planet go or no-go once its preflight is known', async () => {
    open({
      preflights: new Map([
        ['alpha', preflight('go')],
        ['beta', preflight('no-go')],
      ]),
    });
    const sheet = await openSheet();

    await waitFor(() => expect(entry(sheet, 'alpha').textContent).toContain('Go'));
    await waitFor(() => expect(entry(sheet, 'beta').textContent).toContain('No-go'));
  });

  it('keeps the other repositories collapsed and unread until they are opened', async () => {
    const fake = open({ others: ['setup'] });
    const sheet = await openSheet();
    await waitFor(() => expect(entry(sheet, 'alpha')).toBeDefined());

    const others = within(sheet).getByRole('region', { name: 'Other repositories' });
    const toggle = within(others).getByRole('button', { name: /^Other repositories/u });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(others).queryByRole('button', { name: 'Register setup' })).toBeNull();
    expect(fake.calls.otherRepositoryReads).toBe(0);

    await userEvent.click(toggle);

    expect(await within(others).findByRole('button', { name: 'Register setup' })).toBeDefined();
    expect(fake.calls.otherRepositoryReads).toBe(1);
  });

  it('lists the other repositories once opened and registers one', async () => {
    const fake = open({ others: ['setup'] });
    const sheet = await openSheet();

    const others = within(sheet).getByRole('region', { name: 'Other repositories' });
    await userEvent.click(within(others).getByRole('button', { name: /^Other repositories/u }));
    await userEvent.click(await within(others).findByRole('button', { name: 'Register setup' }));

    expect(fake.calls.registered).toEqual(['setup']);
    await waitFor(() => expect(entry(sheet, 'setup')).toBeDefined());
    expect(await within(others).findByText('No other repositories.')).toBeDefined();
  });
});

describe('sending an issue on a mission from the planets sheet (issue #129)', () => {
  const sendSheet = async (number: number, title: string) => {
    const sheet = await openSheet();
    await userEvent.click(entry(sheet, 'beta'));
    const card = await within(sheet).findByRole('article', { name: `#${number} ${title}` });
    await userEvent.click(
      within(card).getByRole('button', { name: `Send #${number} on a mission` }),
    );
    return { sheet, send: screen.getByRole('dialog', { name: `Send #${number} on a mission` }) };
  };

  it('offers Send on a mission next to Implement, not on an issue an agent is on', async () => {
    open();
    const sheet = await openSheet();
    await userEvent.click(entry(sheet, 'beta'));

    const eight = await within(sheet).findByRole('article', { name: '#8 feat: issue list' });
    expect(within(eight).getByRole('button', { name: 'Send #8 on a mission' })).toBeDefined();
    const seven = within(sheet).getByRole('article', { name: '#7 Login breaks' });
    expect(within(seven).queryByRole('button', { name: 'Send #7 on a mission' })).toBeNull();
  });

  it('sends the lane the owner picks and says so under the planet', async () => {
    const { calls } = open();
    const { sheet, send } = await sendSheet(8, 'feat: issue list');

    await userEvent.click(within(send).getByRole('button', { name: 'Send as hop' }));

    await waitFor(() => expect(calls.sentMissions).toEqual(['beta #8 hop']));
    const panel = within(sheet).getByRole('group', { name: /^beta /u });
    expect((await within(panel).findByRole('status')).textContent).toBe(
      '#8 is on a mission: queued.',
    );
    expect(screen.queryByRole('dialog', { name: 'Send #8 on a mission' })).toBeNull();
  });

  it('shows why a send is refused', async () => {
    const { calls } = open({
      missionFailure: new RequestError('beta is at manual.', 409),
    });
    const { send } = await sendSheet(3, 'Dark mode');

    await userEvent.click(within(send).getByRole('button', { name: 'Send as full flight' }));

    expect(await within(send).findByText('beta is at manual.')).toBeDefined();
    expect(calls.sentMissions).toEqual(['beta #3 full-flight']);
  });
});
