import { describe, expect, it } from 'vitest';
import type { Mission } from './comms.js';
import { agentsOf, badgesOf, missionsOf, PLANET_LOG_SHOWN } from './planet-model.js';

const mission = (planet: string, number: number, state: Mission['state']): Mission => ({
  id: `00000000-0000-0000-0000-${String(number).padStart(12, '0')}`,
  planet,
  issue: { number, title: `Issue ${number}`, url: `http://gitea/issues/${number}` },
  lane: 'hop',
  state,
  sentAt: number,
});

const MISSIONS = {
  running: mission('pocket-home', 1, 'working'),
  queue: [
    mission('pocket-home', 2, 'queued'),
    mission('pocket-comms', 3, 'queued'),
    mission('pocket-home', 4, 'queued'),
  ],
  log: Array.from({ length: PLANET_LOG_SHOWN + 2 }, (_, index) =>
    mission('pocket-home', 10 + index, 'merged'),
  ),
  newCount: 0,
};

describe('a planet in the column', () => {
  it("narrows Mission Control to the planet's missions", () => {
    const home = missionsOf(MISSIONS, 'pocket-home');
    expect(home.running?.issue.number).toBe(1);
    expect(home.queued.map((one) => one.issue.number)).toEqual([2, 4]);
    expect(home.log).toHaveLength(PLANET_LOG_SHOWN);
    expect(missionsOf(MISSIONS, 'pocket-comms').running).toBeUndefined();
  });

  it('counts the running and queued missions for the badges', () => {
    expect(badgesOf(MISSIONS, 'pocket-home')).toEqual({ running: 1, queued: 2 });
    expect(badgesOf(MISSIONS, 'pocket-comms')).toEqual({ running: 0, queued: 1 });
    expect(badgesOf(undefined, 'pocket-home')).toEqual({ running: 0, queued: 0 });
  });

  it('lists the planet agents, those that need you first, each once', () => {
    const agent = (ref: string, planet?: string) => ({
      ref,
      paneId: `w:${ref}`,
      status: 'working' as const,
      title: ref,
      workspace: 'w',
      changedAt: 1,
      needsYou: false,
      background: [],
      ...(planet === undefined ? {} : { planet }),
    });
    const overview = {
      needsYou: [agent('a', 'pocket-home'), agent('b', 'pocket-comms')],
      groups: [
        {
          key: 'pocket-home',
          name: 'pocket-home',
          agents: [agent('a', 'pocket-home'), agent('c', 'pocket-home')],
        },
        { key: 'other', name: 'pocket-home', agents: [agent('d')] },
      ],
    };
    expect(agentsOf(overview, 'pocket-home').map((one) => one.ref)).toEqual(['a', 'c']);
  });
});
