import { describe, expect, it } from 'vitest';
import {
  assignColors,
  type GitInfo,
  gitWhere,
  isRebuilt,
  moves,
  nestRows,
  parseCounts,
  placeOf,
  repoName,
  spaceAvatar,
  tabHint,
  tabLabel,
} from './sessions-model.js';

const git = (over: Partial<GitInfo>): GitInfo => ({
  name: 'herdr',
  branch: 'master',
  ahead: 0,
  behind: 0,
  repo: '[null,"/r/.git"]',
  linked: false,
  ...over,
});

describe('repoName', () => {
  it('names a repo by the folder that holds its .git', () => {
    expect(repoName('/Users/me/herdr/.git')).toBe('herdr');
  });

  it('names a bare repo by its own folder, without .git', () => {
    expect(repoName('/srv/git/herdr.git')).toBe('herdr');
  });

  it('names a hidden bare repo by the folder that holds it', () => {
    expect(repoName('/Users/me/herdr/.bare')).toBe('herdr');
  });
});

describe('spaceAvatar', () => {
  it('takes the leading emoji whole', () => {
    expect(spaceAvatar('🚀 launch')).toBe('🚀');
    expect(spaceAvatar('👩‍💻 dev')).toBe('👩‍💻');
  });

  it('takes the first letter in upper case', () => {
    expect(spaceAvatar('api')).toBe('A');
  });

  it('shows a question mark for an empty name', () => {
    expect(spaceAvatar('')).toBe('?');
  });
});

describe('placeOf', () => {
  const space = { folder: '/made', tabs: [{ id: 't1' }] };

  it('is the live folder of the first terminal in the space', () => {
    expect(
      placeOf(space, [
        { tab: 'other', cwd: '/x' },
        { tab: 't1', cwd: '/live' },
      ]),
    ).toBe('/live');
  });

  it('falls back to the folder the space was made in', () => {
    expect(placeOf(space, [{ tab: 't1', cwd: null }])).toBe('/made');
  });
});

describe('parseCounts', () => {
  it('reads ahead and behind from git rev-list', () => {
    expect(parseCounts({ code: 0, stdout: '2\t1\n' })).toEqual([2, 1]);
  });

  it('is zero when there is no upstream', () => {
    expect(parseCounts({ code: 128, stdout: '' })).toEqual([0, 0]);
  });
});

describe('gitWhere', () => {
  it('shows the repo and the branch when the name says neither', () => {
    expect(gitWhere(git({ branch: 'spike' }), null, 'work')).toBe('herdr · spike');
  });

  it('leaves out master and main', () => {
    expect(gitWhere(git({ branch: 'main' }), null, 'work')).toBe('herdr');
  });

  it('leaves out what the name already says, also after an emoji', () => {
    expect(gitWhere(git({ branch: 'spike' }), null, '🚀 Spike')).toBe('herdr');
    expect(gitWhere(git({ branch: 'spike' }), null, 'herdr')).toBe('spike');
  });

  it('leaves out the repo of a worktree row', () => {
    expect(gitWhere(git({ branch: 'spike' }), '└─', 'work')).toBe('spike');
  });
});

describe('nestRows', () => {
  const main = { id: 'a', g: git({}) };
  const plain = { id: 'b', g: null };
  const tree1 = { id: 'c', g: git({ linked: true }) };
  const tree2 = { id: 'd', g: git({ linked: true }) };
  const lone = { id: 'e', g: git({ linked: true, repo: '[null,"/other/.git"]' }) };

  it('puts each worktree under its main checkout and marks the last', () => {
    const rows = nestRows([tree1, plain, main, tree2, lone]);
    expect(rows.map((r) => [r.id, r.tree])).toEqual([
      ['b', null],
      ['a', null],
      ['c', '├─'],
      ['d', '└─'],
      ['e', null],
    ]);
  });
});

describe('moves', () => {
  it('is empty when the order is already right', () => {
    expect(moves(['a', 'b'], ['a', 'b'])).toEqual([]);
  });

  it('gives the moves in order, each index counting the earlier moves', () => {
    expect(moves(['c', 'a', 'b'], ['a', 'b', 'c'])).toEqual([
      { id: 'a', index: 1 },
      { id: 'b', index: 2 },
    ]);
  });
});

describe('assignColors', () => {
  const palette = ['p1', 'p2', 'p3'];

  it('keeps known colors, drops gone spaces and gives new ones the least used color', () => {
    const { colors, changed } = assignColors(
      [
        { id: 'a', name: 'a' },
        { id: 'b', name: 'b' },
      ],
      { a: 'p1', gone: 'p2' },
      palette,
    );
    expect(colors).toEqual({ a: 'p1', b: 'p2' });
    expect(changed).toBe(true);
  });

  it('gives the home space no color', () => {
    expect(assignColors([{ id: 'h', name: '~' }], {}, palette)).toEqual({
      colors: {},
      changed: false,
    });
  });
});

describe('tab names', () => {
  const panes = [
    { tab: 't1', terminal: 'x', title: 'zsh', program: { name: 'zsh', shell: true } },
    { tab: 't2', terminal: 'y', title: 'c', program: { name: 'Claude Code', shell: false } },
  ];

  it('labels a tab by its own name, else by what it runs', () => {
    expect(tabLabel({ id: 't1', named: true, name: 'api', index: 1 }, panes)).toBe('api');
    expect(tabLabel({ id: 't2', named: false, name: '2', index: 2 }, panes)).toBe('Claude Code');
    expect(tabLabel({ id: 't9', named: false, name: '3', index: 3 }, panes)).toBe('Tab 3');
  });

  it('hints only at what is not a bare shell', () => {
    expect(tabHint({ id: 't1', named: false, name: '1', index: 1 }, panes)).toBe('');
    expect(tabHint({ id: 't2', named: false, name: '2', index: 2 }, panes)).toBe('Claude Code');
  });
});

describe('isRebuilt', () => {
  it('is true only when another core answers at the address', () => {
    expect(
      isRebuilt({ name: 'm', state: 'unreachable', why: 'a different core answers there ("x")' }),
    ).toBe(true);
    expect(isRebuilt({ name: 'm', state: 'unreachable', why: 'timeout' })).toBe(false);
    expect(isRebuilt(undefined)).toBe(false);
  });
});
