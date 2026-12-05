import { describe, expect, it } from 'vitest';
import type { OverallUsageView } from './comms-client.js';
import { shortWindow, usageChip } from './usage-words.js';

const at = 1_800_000_000_000;
const today = {
  inputTokens: 5_300_000,
  outputTokens: 25_700,
  cost: { usd: 4.15, estimated: true },
};
const window = (name: string, usedPercent: number) => ({ name, usedPercent, resetsAt: at });

describe('shortWindow (spec 050)', () => {
  it('names the windows short, and any other with spaces', () => {
    expect(shortWindow('five_hour')).toBe('5h');
    expect(shortWindow('seven_day')).toBe('7d');
    expect(shortWindow('opus_week')).toBe('opus week');
  });
});

describe('usageChip (spec 050)', () => {
  it('shows the window with the highest percent, as a whole percent', () => {
    const usage: OverallUsageView = {
      limits: { at, windows: [window('five_hour', 42.7), window('seven_day', 18)] },
      today,
    };
    expect(usageChip(usage)).toEqual({
      label: '5h 42%',
      accessibleLabel: 'Usage, 5 hours at 42%',
      tone: 'default',
    });
  });

  it('warns from 80 % on', () => {
    const chip = (percent: number) =>
      usageChip({
        limits: { at, windows: [window('five_hour', 31), window('seven_day', percent)] },
        today,
      });
    expect(chip(79.9)).toMatchObject({ label: '7d 79%', tone: 'default' });
    expect(chip(80)).toMatchObject({ label: '7d 80%', tone: 'warning' });
    expect(chip(86)).toEqual({
      label: '7d 86%',
      accessibleLabel: 'Usage, 7 days at 86%',
      tone: 'warning',
    });
  });

  it("shows today's cost when no mission has reported the limits", () => {
    expect(usageChip({ today })).toEqual({
      label: '$4.15 today',
      accessibleLabel: 'Usage, $4.15 today',
      tone: 'default',
    });
  });

  it("shows today's cost when the limits have reset since the report", () => {
    expect(usageChip({ limits: { at, windows: [] }, today })).toMatchObject({
      label: '$4.15 today',
    });
  });

  it('shows a small cost as less than a cent', () => {
    expect(
      usageChip({ today: { ...today, cost: { usd: 0.004, estimated: false } } }),
    ).toMatchObject({ label: '< $0.01 today' });
  });

  it('shows no chip without a window and without a cost', () => {
    expect(usageChip({ today: { inputTokens: 0, outputTokens: 0 } })).toBeUndefined();
    expect(
      usageChip({ limits: { at, windows: [] }, today: { inputTokens: 1, outputTokens: 1 } }),
    ).toBeUndefined();
  });
});
