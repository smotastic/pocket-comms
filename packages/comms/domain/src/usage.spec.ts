import { describe, expect, it } from 'vitest';
import {
  claudePriceOf,
  estimateClaudeCost,
  latestLimitReport,
  sumUsage,
  type UsageRecord,
} from './usage.js';

const record = (overrides: Partial<UsageRecord> = {}): UsageRecord => ({
  at: 1_000,
  model: 'claude-opus-5-5',
  input: 0,
  cacheWrite5m: 0,
  cacheWrite1h: 0,
  cacheRead: 0,
  output: 0,
  cost: undefined,
  ...overrides,
});

describe('the Claude prices', () => {
  it('finds the most specific family of a model', () => {
    expect(claudePriceOf('claude-opus-5-5')?.input).toBe(4);
    expect(claudePriceOf('claude-opus-5')?.input).toBe(5);
    expect(claudePriceOf('claude-haiku-4-5-20251001')?.input).toBe(1);
    expect(claudePriceOf('claude-sonnet-5-5')?.cacheRead).toBe(0.1);
  });

  it('knows no price for a model outside the table', () => {
    expect(claudePriceOf('claude-unknown-9')).toBeUndefined();
    expect(claudePriceOf('<synthetic>')).toBeUndefined();
  });

  it('estimates the cost of every kind of token in US dollars', () => {
    // Opus 5.5: $4 input, $20 output, $0.20 cache reads; writes 1.25x (5 min) and 2x (1 h).
    const cost = estimateClaudeCost(
      record({
        input: 1_000_000,
        output: 1_000_000,
        cacheRead: 1_000_000,
        cacheWrite5m: 1_000_000,
        cacheWrite1h: 1_000_000,
      }),
    );
    expect(cost).toBeCloseTo(4 + 20 + 0.2 + 5 + 8, 6);
  });

  it('has no estimate for a model without a price', () => {
    expect(estimateClaudeCost(record({ model: 'claude-unknown-9', input: 5 }))).toBeUndefined();
  });
});

describe('the usage sum', () => {
  it('sums tokens, with cache reads and writes as input', () => {
    const usage = sumUsage(
      [
        record({ input: 10, cacheRead: 100, cacheWrite5m: 5, cacheWrite1h: 7, output: 3 }),
        record({ input: 1, output: 2, model: 'claude-sonnet-5-5' }),
      ],
      'claude',
    );
    expect(usage.inputTokens).toBe(123);
    expect(usage.outputTokens).toBe(5);
    expect(usage.model).toBe('claude-sonnet-5-5');
    expect(usage.cost?.estimated).toBe(true);
  });

  it("keeps Pi's own cost, not estimated", () => {
    const usage = sumUsage(
      [record({ model: 'gpt-6-luna', cost: 0.25 }), record({ model: 'gpt-6-luna', cost: 0.5 })],
      'pi',
    );
    expect(usage.cost).toEqual({ usd: 0.75, estimated: false });
  });

  it('shows no cost when a Claude model has no price', () => {
    const usage = sumUsage([record({ model: 'claude-unknown-9', input: 4 })], 'claude');
    expect(usage.cost).toBeUndefined();
    expect(usage.inputTokens).toBe(4);
  });

  it('counts only the records since a time', () => {
    const usage = sumUsage(
      [record({ at: 100, input: 1 }), record({ at: 200, input: 2 })],
      'claude',
      150,
    );
    expect(usage.inputTokens).toBe(2);
  });

  it('has no model and nothing used without records', () => {
    expect(sumUsage([], 'claude')).toEqual({
      model: undefined,
      inputTokens: 0,
      outputTokens: 0,
      cost: undefined,
    });
  });
});

describe('the latest limit report', () => {
  it('takes the newest report', () => {
    const report = latestLimitReport([
      { at: 1, windows: [{ name: 'five_hour', usedPercent: 10, resetsAt: 5 }] },
      { at: 3, windows: [{ name: 'five_hour', usedPercent: 42, resetsAt: 9 }] },
      { at: 2, windows: [] },
    ]);
    expect(report?.at).toBe(3);
    expect(report?.windows[0]?.usedPercent).toBe(42);
  });

  it('is none without reports', () => {
    expect(latestLimitReport([])).toBeUndefined();
  });
});
