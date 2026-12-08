import { describe, expect, it } from 'vitest';
import {
  cleanTitle,
  details,
  duration,
  groupAgents,
  kidStatus,
  leadPanes,
  pinsToKeep,
  stampChanges,
  subTree,
  tabTitle,
} from './agents-model.js';

describe('cleanTitle', () => {
  it('drops a status glyph or spinner and its separator', () => {
    expect(cleanTitle('✦  Working')).toBe('Working');
    expect(cleanTitle('⠋ - Thinking')).toBe('Thinking');
    expect(cleanTitle('[ ! ] fix it')).toBe('fix it');
  });

  it('keeps a leading bracket, quote or emoji', () => {
    expect(cleanTitle('[web] login')).toBe('[web] login');
    expect(cleanTitle('🔴 login')).toBe('🔴 login');
  });

  it('is empty for nothing', () => {
    expect(cleanTitle(undefined)).toBe('');
  });
});

describe('leadPanes', () => {
  const pane = (tab: string, terminal: string, agent: boolean, focused = false) => ({
    tab,
    terminal,
    focused,
    program: { agent },
  });

  it('takes the first agent, else the focused terminal, else the first terminal', () => {
    const leads = leadPanes([
      pane('a', 'a1', false),
      pane('a', 'a2', true),
      pane('b', 'b1', false),
      pane('b', 'b2', false, true),
      pane('c', 'c1', false),
      { tab: 'c', terminal: null, focused: true, program: { agent: false } },
    ]);
    expect([...leads].map(([tab, p]) => [tab, p.terminal])).toEqual([
      ['a', 'a2'],
      ['b', 'b2'],
      ['c', 'c1'],
    ]);
  });
});

describe('tabTitle', () => {
  const lead = (title: string) => ({
    title,
    terminal: 't1',
    program: { name: 'Claude Code', key: 'claude' },
  });

  it("shows the agent's own title for an unnamed tab", () => {
    expect(tabTitle({ name: '2', named: false }, lead('✦ Fix the login'))).toBe('Fix the login');
  });

  it('keeps a name someone gave the tab', () => {
    expect(tabTitle({ name: 'api', named: true }, lead('Fix the login'))).toBe('api');
  });

  it('ignores a title that tells nothing: a path, a host or the program', () => {
    expect(tabTitle({ name: '2', named: false }, lead('~/code/app'))).toBe('2');
    expect(tabTitle({ name: '2', named: false }, lead('me@host'))).toBe('2');
    expect(tabTitle({ name: '2', named: false }, lead('Claude Code'))).toBe('2');
  });
});

describe('kidStatus', () => {
  it("takes a listed sub-agent's own status", () => {
    expect(kidStatus({ address: 'k', status: 'working' }, new Map([['k', 'done']]))).toBe('done');
  });

  it('counts an error as blocked and a done sub-agent as idle', () => {
    expect(kidStatus({ address: 'k', status: 'error' }, new Map())).toBe('blocked');
    expect(kidStatus({ address: 'k', status: 'done' }, new Map())).toBe('idle');
  });
});

describe('duration', () => {
  it('reads minutes, hours and days', () => {
    expect(duration(30_000)).toBe('<1m');
    expect(duration(5 * 60_000)).toBe('5m');
    expect(duration(3 * 3_600_000)).toBe('3h');
    expect(duration(2 * 86_400_000)).toBe('2d');
  });
});

describe('subTree', () => {
  it('lists live sub-agents depth first with their tree lines', () => {
    const all = [
      { address: 'k1', parent: 'p', state: 'live' },
      { address: 'k2', parent: 'p', state: 'live' },
      { address: 'k3', parent: 'k1', state: 'live' },
      { address: 'gone', parent: 'p', state: 'exited' },
    ];
    expect(subTree(all, 'p').map((s) => [s.t.address, s.lines.join('')])).toEqual([
      ['k1', '├'],
      ['k3', '│└'],
      ['k2', '└'],
    ]);
  });
});

describe('groupAgents', () => {
  const agent = (address: string, space: string, rank: number, pinned = false) => ({
    address,
    space,
    space_name: space,
    pinned,
    rank,
  });
  const rankOf = (a: { rank: number }) => a.rank;

  it('makes priority sections in the order the agents come', () => {
    const groups = groupAgents({
      agents: [agent('a', 's1', 2), agent('b', 's2', 4), agent('c', 's3', 2)],
      byPriority: true,
      rankOf,
      repoOf: () => null,
    });
    expect(groups.map((g) => [g.id, g.label, g.status, g.members.map((m) => m.address)])).toEqual([
      ['sec-2', 'Working', 'working', ['a', 'c']],
      ['sec-4', 'Needs you', 'blocked', ['b']],
    ]);
  });

  it('puts every worktree of a repository in one group, and a space without one alone', () => {
    const repos: Record<string, { id: string; name: string } | null> = {
      main: { id: 'r1', name: 'pocket-comms' },
      tree: { id: 'r1', name: 'pocket-comms' },
    };
    const groups = groupAgents({
      agents: [agent('a', 'main', 1), agent('b', 'plain', 1), agent('c', 'tree', 2)],
      byPriority: false,
      rankOf,
      repoOf: (a) => repos[a.space] ?? null,
    });
    expect(groups.map((g) => [g.id, g.label, g.members.map((m) => m.address)])).toEqual([
      ['repo-r1', 'pocket-comms', ['a', 'c']],
      ['sp-plain', 'plain', ['b']],
    ]);
  });

  it('puts pinned agents first, in a group of their own', () => {
    const groups = groupAgents({
      agents: [agent('a', 's1', 1), agent('p', 's2', 1, true)],
      byPriority: true,
      rankOf,
      repoOf: () => null,
    });
    expect(groups.map((g) => [g.id, g.members.map((m) => m.address)])).toEqual([
      ['pinned', ['p']],
      ['sec-1', ['a']],
    ]);
  });
});

describe('details', () => {
  it('shows no automatic tab number, unless two rows of a space would read the same', () => {
    const shown = details(
      [
        { address: 'a', space_name: 'web' },
        { address: 'b', space_name: 'api' },
        { address: 'c', space_name: 'api' },
        { address: 'd', space_name: 'ops' },
      ],
      new Map([
        ['a', 'Fix login'],
        ['b', '2'],
        ['c', '3'],
        ['d', '1'],
      ]),
    );
    expect(Object.fromEntries(shown)).toEqual({ a: 'Fix login', b: '2', c: '3', d: null });
  });
});

describe('stampChanges', () => {
  it('stamps a changed status, counting done and idle as one', () => {
    const { changed, dirty } = stampChanges(
      { a: { s: 'idle', at: 1 }, b: { s: 'working', at: 1 } },
      [
        { address: 'a', status: 'done' },
        { address: 'b', status: 'blocked' },
      ],
      100,
    );
    expect(dirty).toBe(true);
    expect(changed).toEqual({ a: { s: 'idle', at: 1 }, b: { s: 'blocked', at: 100 } });
  });

  it('drops agents gone for 30 days, only when something changed', () => {
    const old = { gone: { s: 'idle', at: 0 } };
    const later = 31 * 86_400_000;
    expect(stampChanges(old, [], later)).toEqual({ changed: old, dirty: false });
    const { changed } = stampChanges(old, [{ address: 'a', status: 'idle' }], later);
    expect(Object.keys(changed)).toEqual(['a']);
  });
});

describe('pinsToKeep', () => {
  it('keeps a pin until its terminal is back and shows the pin label', () => {
    const { keep, pin } = pinsToKeep(
      ['away', 'back', 'done'],
      [
        { address: 'back', state: 'live', labels: {} },
        { address: 'done', state: 'live', labels: { 'herdr.pinned': '1' } },
      ],
      new Set(),
    );
    expect(keep).toEqual(['away', 'back']);
    expect(pin).toEqual(['back']);
  });

  it('asks to pin a terminal only once', () => {
    const { pin } = pinsToKeep(
      ['back'],
      [{ address: 'back', state: 'live', labels: {} }],
      new Set(['back']),
    );
    expect(pin).toEqual([]);
  });
});
