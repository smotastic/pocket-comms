import { describe, expect, it } from 'vitest';
import type { MissionView, MissionsView } from './comms-client.js';
import { missionCountWords, missionCounts, planetMissions } from './planet-missions.js';

const mission = (overrides: Partial<MissionView> & Pick<MissionView, 'id'>): MissionView => ({
  planet: 'pocket-learning',
  issue: { number: 1, title: 'A', url: 'http://g/1' },
  lane: 'hop',
  state: 'queued',
  sentAt: 0,
  ...overrides,
});

const data: MissionsView = {
  running: mission({ id: 'r', state: 'working' }),
  queue: [
    mission({ id: 'q5', sentAt: 1 }),
    mission({ id: 'other', planet: 'pocket-lens', sentAt: 2 }),
    mission({ id: 'q4', sentAt: 3 }),
  ],
  log: [
    mission({ id: 'd2', state: 'awaiting-deploy', finishedAt: 20 }),
    mission({ id: 'with', state: 'awaiting-deploy', deployWith: 'd2', finishedAt: 25 }),
    mission({ id: 'done', state: 'deployed', finishedAt: 30 }),
    mission({ id: 'p1', state: 'failed', pausing: true, finishedAt: 10 }),
    mission({ id: 'old', state: 'failed', finishedAt: 5 }),
  ],
  newCount: 0,
};

describe("a planet's missions (spec 069)", () => {
  it('lists the running, the queued in queue order, then those that need the owner', () => {
    expect(planetMissions(data, 'pocket-learning').map((each) => each.id)).toEqual([
      'r',
      'q5',
      'q4',
      'p1',
      'd2',
    ]);
    expect(planetMissions(data, 'pocket-lens').map((each) => each.id)).toEqual(['other']);
    expect(planetMissions(data, 'pocket-home')).toEqual([]);
  });

  it('counts them by kind, in words with no part for 0', () => {
    const counts = missionCounts(data, 'pocket-learning');
    expect(counts).toEqual({ running: 1, queued: 2, needsYou: 2 });
    expect(missionCountWords(counts)).toEqual([
      '1 on a mission',
      '2 queued',
      '2 missions need you',
    ]);
    expect(missionCountWords({ running: 0, queued: 0, needsYou: 1 })).toEqual([
      '1 mission needs you',
    ]);
    expect(missionCountWords(missionCounts(data, 'pocket-home'))).toEqual([]);
  });
});
