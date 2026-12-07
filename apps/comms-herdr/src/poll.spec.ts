import { describe, expect, it } from 'vitest';
import { ANSWERING_MS, IDLE_MS, nextTick } from './poll.js';

describe('how often the column reads', () => {
  it('reads every 2 seconds while Pi answers and every 15 seconds otherwise', () => {
    expect(ANSWERING_MS).toBe(2_000);
    expect(IDLE_MS).toBe(15_000);
    expect(nextTick({ visible: true, answering: true })).toEqual({
      delay: ANSWERING_MS,
      read: true,
    });
    expect(nextTick({ visible: true, answering: false })).toEqual({ delay: IDLE_MS, read: true });
  });

  it('does not read while the window is hidden, and looks again later', () => {
    expect(nextTick({ visible: false, answering: true })).toEqual({ delay: IDLE_MS, read: false });
  });
});
