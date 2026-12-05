import { describe, expect, it } from '@effect/vitest';
import type { UsageRecord } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { UsageInbound } from '../ports/usage.inbound.port.js';
import { fakeAgent, fakeLayer, FakeState } from '../testing/fakes.js';

const layer = () => UsageInbound.layer.pipe(Layer.provideMerge(fakeLayer()));

const record = (overrides: Partial<UsageRecord>): UsageRecord => ({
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

const withAgents = Effect.gen(function* () {
  const state = yield* FakeState;
  state.agents = [
    fakeAgent({ paneId: 'w1:p1', name: 'kirk', kind: 'claude', session: 'k' }),
    fakeAgent({ paneId: 'w1:p2', name: 'spock', kind: 'pi', session: 's' }),
    fakeAgent({ paneId: 'w1:p3', name: 'bones', kind: 'codex' }),
  ];
  state.conversations.set('k', {
    entries: [],
    modifiedAt: 0,
    usage: [record({ at: 100, input: 1_000_000 }), record({ at: 900, input: 10, output: 20 })],
  });
  state.conversations.set('s', {
    entries: [],
    modifiedAt: 0,
    usage: [record({ at: 950, model: 'openai/gpt-6-luna', input: 5, output: 5, cost: 0.5 })],
  });
  return state;
});

describe('UsageInbound.agent', () => {
  it.effect("sums a Claude agent's usage with an estimated cost", () =>
    Effect.gen(function* () {
      yield* withAgents;
      const usage = yield* UsageInbound.use((inbound) => inbound.agent('kirk'));
      expect(usage.model).toBe('claude-opus-5-5');
      expect(usage.inputTokens).toBe(1_000_010);
      expect(usage.outputTokens).toBe(20);
      expect(usage.cost?.estimated).toBe(true);
      expect(usage.cost?.usd).toBeCloseTo(4 + (10 * 4 + 20 * 20) / 1_000_000, 9);
    }).pipe(Effect.provide(layer())),
  );

  it.effect("keeps a Pi agent's own cost", () =>
    Effect.gen(function* () {
      yield* withAgents;
      const usage = yield* UsageInbound.use((inbound) => inbound.agent('spock'));
      expect(usage.cost).toEqual({ usd: 0.5, estimated: false });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('has no usage for an agent the app reads no conversation of', () =>
    Effect.gen(function* () {
      yield* withAgents;
      const error = yield* UsageInbound.use((inbound) => inbound.agent('bones')).pipe(Effect.flip);
      expect(error._tag).toBe('ConversationUnavailableError');
    }).pipe(Effect.provide(layer())),
  );
});

describe('UsageInbound.overall', () => {
  it.effect("sums today's usage of the live agents and takes the newest limit report", () =>
    Effect.gen(function* () {
      const state = yield* withAgents;
      state.limitReports = [
        { at: 1, windows: [{ name: 'five_hour', usedPercent: 10, resetsAt: 2 }] },
        {
          at: 5,
          windows: [
            { name: 'five_hour', usedPercent: 42, resetsAt: 9_000 },
            { name: 'seven_day', usedPercent: 99, resetsAt: -1 },
          ],
        },
      ];
      const overall = yield* UsageInbound.use((inbound) => inbound.overall(500));
      expect(overall.today.inputTokens).toBe(15);
      expect(overall.today.outputTokens).toBe(25);
      expect(overall.today.cost?.estimated).toBe(true);
      expect(overall.limits?.at).toBe(5);
      // The test clock stands at 0: the window that reset before it is left out.
      expect(overall.limits?.windows.map((window) => window.name)).toEqual(['five_hour']);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('has no limits without a report and counts an unreadable conversation as none', () =>
    Effect.gen(function* () {
      const state = yield* withAgents;
      state.conversations.delete('s');
      const overall = yield* UsageInbound.use((inbound) => inbound.overall(500));
      expect(overall.limits).toBeUndefined();
      expect(overall.today.inputTokens).toBe(10);
    }).pipe(Effect.provide(layer())),
  );
});
