import type { ConversationFormat } from './agent.js';

/**
 * One answer of a model, as an agent's conversation file records it (spec 048): when, on which
 * model, its tokens, and the cost when the agent wrote one (Pi does, Claude does not).
 */
export interface UsageRecord {
  /** Epoch milliseconds. */
  readonly at: number;
  readonly model: string | undefined;
  readonly input: number;
  readonly cacheWrite5m: number;
  readonly cacheWrite1h: number;
  readonly cacheRead: number;
  readonly output: number;
  /** US dollars, as the agent wrote it. */
  readonly cost: number | undefined;
}

/** A cost in US dollars; `estimated` when Comms worked it out from its price table. */
export interface UsageCost {
  readonly usd: number;
  readonly estimated: boolean;
}

/** The usage of a conversation, or of today: input tokens count cache reads and writes in. */
export interface Usage {
  /** The model of the newest record. */
  readonly model: string | undefined;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cost: UsageCost | undefined;
}

/** List prices in US dollars per million tokens. */
export interface ClaudePrice {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
}

// Anthropic's list prices of 2026-11 (input, output, cache reads). Cache writes cost 1.25 times
// the input price for 5 minutes and 2 times for 1 hour. Updated by hand; a model not named here
// shows no cost rather than a wrong one.
const CLAUDE_PRICES: ReadonlyArray<readonly [string, ClaudePrice]> = [
  ['claude-fable-5-2', { input: 8, output: 40, cacheRead: 0.2 }],
  ['claude-mythos-5-2', { input: 8, output: 40, cacheRead: 0.2 }],
  ['claude-fable-5-1', { input: 10, output: 50, cacheRead: 1 }],
  ['claude-mythos-5-1', { input: 10, output: 50, cacheRead: 1 }],
  ['claude-fable-5', { input: 10, output: 50, cacheRead: 1 }],
  ['claude-opus-5-5', { input: 4, output: 20, cacheRead: 0.2 }],
  ['claude-opus-5', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-opus-4-8', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-opus-4-7', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-opus-4-6', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-opus-4-5', { input: 5, output: 25, cacheRead: 0.5 }],
  ['claude-sonnet-5-5', { input: 2, output: 10, cacheRead: 0.1 }],
  ['claude-sonnet-5', { input: 2, output: 10, cacheRead: 0.2 }],
  ['claude-sonnet-4-6', { input: 3, output: 15, cacheRead: 0.3 }],
  ['claude-sonnet-4-5', { input: 3, output: 15, cacheRead: 0.3 }],
  ['claude-haiku-5-5', { input: 0.1, output: 0.5, cacheRead: 0.01 }],
  ['claude-haiku-4-5', { input: 1, output: 5, cacheRead: 0.1 }],
];

// The longest name first, so `claude-opus-5-5` is not taken for `claude-opus-5`.
const BY_LENGTH = [...CLAUDE_PRICES].sort(([a], [b]) => b.length - a.length);

/** The list price of a Claude model, by its family; none for a model outside the table. */
export const claudePriceOf = (model: string): ClaudePrice | undefined =>
  BY_LENGTH.find(([name]) => model === name || model.startsWith(`${name}-`))?.[1];

const PER_TOKEN = 1 / 1_000_000;

/** What a Claude answer would cost at list prices; none for a model without a price. */
export const estimateClaudeCost = (record: UsageRecord): number | undefined => {
  const price = record.model === undefined ? undefined : claudePriceOf(record.model);
  if (price === undefined) return undefined;
  return (
    (record.input * price.input +
      record.cacheWrite5m * price.input * 1.25 +
      record.cacheWrite1h * price.input * 2 +
      record.cacheRead * price.cacheRead +
      record.output * price.output) *
    PER_TOKEN
  );
};

/** The cost of one record: the agent's own, or for Claude an estimate. */
const costOf = (record: UsageRecord, format: ConversationFormat): UsageCost | undefined => {
  if (record.cost !== undefined) return { usd: record.cost, estimated: false };
  if (format !== 'claude') return undefined;
  const usd = estimateClaudeCost(record);
  return usd === undefined ? undefined : { usd, estimated: true };
};

/** Adds two costs; a sum is estimated when any part of it is. */
export const addCosts = (
  a: UsageCost | undefined,
  b: UsageCost | undefined,
): UsageCost | undefined =>
  a === undefined
    ? b
    : b === undefined
      ? a
      : { usd: a.usd + b.usd, estimated: a.estimated || b.estimated };

/**
 * The usage of `records` of one conversation format, only those at or after `since` when given.
 * A record without a cost adds its tokens and nothing to the cost.
 */
export const sumUsage = (
  records: ReadonlyArray<UsageRecord>,
  format: ConversationFormat,
  since?: number,
): Usage => {
  let usage: Usage = { model: undefined, inputTokens: 0, outputTokens: 0, cost: undefined };
  for (const record of records) {
    if (since !== undefined && record.at < since) continue;
    usage = {
      model: record.model ?? usage.model,
      inputTokens:
        usage.inputTokens +
        record.input +
        record.cacheRead +
        record.cacheWrite5m +
        record.cacheWrite1h,
      outputTokens: usage.outputTokens + record.output,
      cost: addCosts(usage.cost, costOf(record, format)),
    };
  }
  return usage;
};

/** Adds the usage of several conversations, such as today's over the live agents. */
export const addUsage = (a: Usage, b: Usage): Usage => ({
  model: undefined,
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cost: addCosts(a.cost, b.cost),
});

/** One of Claude's usage limits as a status line reported it: `five_hour` or `seven_day`. */
export interface LimitWindow {
  readonly name: string;
  readonly usedPercent: number;
  /** Epoch milliseconds. */
  readonly resetsAt: number;
}

/** One status-line report of a mission's Claude, at epoch milliseconds `at`. */
export interface LimitReport {
  readonly at: number;
  readonly windows: ReadonlyArray<LimitWindow>;
}

/** The newest of the reports, or none. */
export const latestLimitReport = (reports: ReadonlyArray<LimitReport>): LimitReport | undefined =>
  reports.reduce<LimitReport | undefined>(
    (newest, report) => (newest === undefined || report.at > newest.at ? report : newest),
    undefined,
  );
