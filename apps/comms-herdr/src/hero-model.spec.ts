import { describe, expect, it } from 'vitest';
import { BEACONS, heroOf } from './hero-model.js';

const statuses = (working: number, blocked: number, other: Array<'done' | 'idle'> = []) => [
  ...Array.from({ length: working }, () => 'working' as const),
  ...Array.from({ length: blocked }, () => 'blocked' as const),
  ...other,
];

describe('the hero', () => {
  it('lights one beacon per working agent, then one per waiting agent', () => {
    expect(heroOf(statuses(3, 1, ['idle', 'done']))).toEqual({
      beacons: ['on', 'on', 'on', 'wait', 'off'],
      kicker: 'Agents · 4 running',
      heading: '1 needs you',
      moving: true,
    });
  });

  it('rests with every beacon dark when no agent works or waits', () => {
    expect(heroOf(statuses(0, 0, ['idle']))).toEqual({
      beacons: ['off', 'off', 'off', 'off', 'off'],
      kicker: 'Agents · 0 running',
      heading: 'No agents are running',
      moving: false,
    });
  });

  it('says nobody needs you while agents only work', () => {
    expect(heroOf(statuses(2, 0)).heading).toBe('Nobody needs you');
  });

  it('lights all five beacons for more agents, working ones first', () => {
    const hero = heroOf(statuses(4, 3));
    expect(BEACONS).toBe(5);
    expect(hero.beacons).toEqual(['on', 'on', 'on', 'on', 'wait']);
    expect(hero.heading).toBe('3 need you');
    expect(hero.kicker).toBe('Agents · 7 running');
  });
});
