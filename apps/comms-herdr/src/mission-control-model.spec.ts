import { describe, expect, it } from 'vitest';
import type { Mission } from './comms.js';
import { actionsOf, controlOf, LOG_SHOWN } from './mission-control-model.js';

const mission = (
  number: number,
  state: Mission['state'],
  extra: Partial<Mission> = {},
): Mission => ({
  id: `00000000-0000-0000-0000-${String(number).padStart(12, '0')}`,
  planet: 'pocket-home',
  issue: { number, title: `Issue ${number}`, url: `http://gitea/issues/${number}` },
  lane: 'hop',
  state,
  sentAt: number,
  ...extra,
});

describe('Mission Control in the column', () => {
  it('shows the running mission, the queue in its order and the newest of the log', () => {
    const log = Array.from({ length: LOG_SHOWN + 3 }, (_, index) => mission(100 + index, 'merged'));
    const control = controlOf({
      running: mission(1, 'working'),
      queue: [mission(3, 'queued'), mission(2, 'queued')],
      log,
      newCount: 0,
    });

    expect(control.running?.issue.number).toBe(1);
    expect(control.queue.map((one) => one.issue.number)).toEqual([3, 2]);
    expect(control.log).toHaveLength(LOG_SHOWN);
    expect(control.log[0]?.issue.number).toBe(100 + LOG_SHOWN + 2);
  });

  it('offers the actions the web app offers, by state', () => {
    expect(actionsOf(mission(1, 'queued'), false)).toEqual(['remove']);
    expect(actionsOf(mission(1, 'lost'), false)).toEqual(['resume']);
    expect(actionsOf(mission(1, 'working'), true)).toEqual(['abort']);
    expect(actionsOf(mission(1, 'releasing'), true)).toEqual([]);
    expect(actionsOf(mission(1, 'deploying'), true)).toEqual([]);
    expect(actionsOf(mission(1, 'awaiting-deploy'), true)).toEqual(['abort', 'deploy']);
    expect(actionsOf(mission(1, 'awaiting-deploy', { deployWith: 'other' }), false)).toEqual([]);
    expect(actionsOf(mission(1, 'down', { pausing: true }), false)).toEqual(['resume-planet']);
    expect(actionsOf(mission(1, 'merged'), false)).toEqual([]);
  });
});
