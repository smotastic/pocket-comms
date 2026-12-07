import { describe, expect, it } from 'vitest';
import type { Mission } from './comms.js';
import { groupMissions, laneLabel, LOG_SHOWN, stateLabel } from './missions-model.js';

const mission = (number: number, state: Mission['state'], sentAt = number): Mission => ({
  id: `00000000-0000-0000-0000-${String(number).padStart(12, '0')}`,
  planet: 'pocket-home',
  issue: { number, title: `Issue ${number}`, url: `http://gitea/issues/${number}` },
  lane: 'hop',
  state,
  sentAt,
});

describe('the missions as the column groups them', () => {
  it('shows the running mission, the queue in its order and the log, newest first', () => {
    const groups = groupMissions({
      running: mission(1, 'working'),
      queue: [mission(3, 'queued'), mission(2, 'queued')],
      log: [mission(4, 'merged', 10), mission(5, 'failed', 20)],
      newCount: 0,
    });

    expect(
      groups.map((group) => [group.title, group.missions.map((one) => one.issue.number)]),
    ).toEqual([
      ['Running', [1]],
      ['Queue', [3, 2]],
      ['Log', [5, 4]],
    ]);
  });

  it('leaves out empty groups and shows only the newest of a long log', () => {
    const log = Array.from({ length: LOG_SHOWN + 5 }, (_, index) => mission(index + 1, 'deployed'));

    const groups = groupMissions({ queue: [], log, newCount: 0 });

    expect(groups).toHaveLength(1);
    expect(groups[0]?.missions).toHaveLength(LOG_SHOWN);
    expect(groups[0]?.missions[0]?.issue.number).toBe(LOG_SHOWN + 5);
  });

  it('names states and lanes in words', () => {
    expect(stateLabel('pull-request')).toBe('pull request');
    expect(laneLabel('full-flight')).toBe('Full flight');
    expect(laneLabel('hop')).toBe('Hop');
  });
});
