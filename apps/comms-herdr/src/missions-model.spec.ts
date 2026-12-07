import { describe, expect, it } from 'vitest';
import type { Mission } from './comms.js';
import { laneLabel, planetRows, stateLabel } from './missions-model.js';

const mission = (planet: string, number: number, state: Mission['state']): Mission => ({
  id: `00000000-0000-0000-0000-${String(number).padStart(12, '0')}`,
  planet,
  issue: { number, title: `Issue ${number}`, url: `http://gitea/issues/${number}` },
  lane: 'hop',
  state,
  sentAt: number,
});

describe('the planets as the Missions tab shows them', () => {
  it('lists every planet, open or collapsed, with what was read of its issues', () => {
    const rows = planetRows({
      planets: ['pocket-comms', 'pocket-home', 'pocket-lens'],
      open: new Set(['pocket-home', 'pocket-lens']),
      issues: new Map<string, ReadonlyArray<{ number: number; title: string }> | string>([
        ['pocket-home', [{ number: 12, title: 'Dark mode' }]],
        ['pocket-lens', 'pocket-lens has no Gitea repository the app can read.'],
      ]),
      missions: undefined,
    });

    const none = { preflight: undefined, badges: { running: 0, queued: 0 } };
    expect(rows).toEqual([
      { name: 'pocket-comms', open: false, issues: undefined, ...none },
      { name: 'pocket-home', open: true, issues: [{ number: 12, title: 'Dark mode' }], ...none },
      {
        name: 'pocket-lens',
        open: true,
        issues: 'pocket-lens has no Gitea repository the app can read.',
        ...none,
      },
    ]);
  });

  it('shows the running or queued mission an issue is on; the log does not count', () => {
    const rows = planetRows({
      planets: ['pocket-home'],
      open: new Set(['pocket-home']),
      issues: new Map([
        [
          'pocket-home',
          [
            { number: 7, title: 'Header' },
            { number: 8, title: 'Footer' },
            { number: 9, title: 'Menu' },
          ],
        ],
      ]),
      missions: {
        running: mission('pocket-home', 7, 'working'),
        queue: [mission('pocket-home', 8, 'queued'), mission('pocket-comms', 9, 'queued')],
        log: [mission('pocket-home', 9, 'failed')],
        newCount: 0,
      },
    });

    expect(rows[0]?.issues).toEqual([
      { number: 7, title: 'Header', mission: { state: 'working', lane: 'hop' } },
      { number: 8, title: 'Footer', mission: { state: 'queued', lane: 'hop' } },
      { number: 9, title: 'Menu' },
    ]);
  });

  it("shows each planet's preflight and its mission badges", () => {
    const [row] = planetRows({
      planets: ['pocket-home'],
      open: new Set(),
      issues: new Map(),
      missions: {
        running: mission('pocket-home', 7, 'working'),
        queue: [mission('pocket-home', 8, 'queued')],
        log: [],
        newCount: 0,
      },
      preflights: new Map([['pocket-home', 'go']]),
    });
    expect(row).toMatchObject({ preflight: 'go', badges: { running: 1, queued: 1 } });
  });

  it('names states and lanes in words', () => {
    expect(stateLabel('pull-request')).toBe('pull request');
    expect(laneLabel('full-flight')).toBe('Full flight');
    expect(laneLabel('hop')).toBe('Hop');
  });
});
