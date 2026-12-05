import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fakeClient, renderApp } from './testing.js';
import { startOfToday, tokens } from './usage-words.js';

describe("the overview's usage (spec 048)", () => {
  it("shows Claude's limits from the newest report and today's usage", async () => {
    const now = Date.now();
    const fake = fakeClient({
      usage: {
        limits: {
          at: now - 12 * 60_000,
          windows: [
            { name: 'five_hour', usedPercent: 42, resetsAt: now + 3 * 3_600_000 },
            { name: 'seven_day', usedPercent: 13.6, resetsAt: now + 4 * 86_400_000 },
          ],
        },
        today: { inputTokens: 2_400_000, outputTokens: 51_000, cost: { usd: 12.5, estimated: true } },
      },
    });
    renderApp({ client: fake.client, path: '/' });

    const usage = await screen.findByRole('region', { name: 'Usage' });
    expect(within(usage).getByRole('progressbar', { name: 'Claude, 5 hours' })).toBeDefined();
    expect(within(usage).getByText('42% · resets in 3h')).toBeDefined();
    expect(within(usage).getByText('13% · resets in 4d')).toBeDefined();
    expect(within(usage).getByText('Reported by a mission 12m ago.')).toBeDefined();
    expect(within(usage).getByText('Today: 2.4M in · 51k out · $12.50 · estimated')).toBeDefined();
    expect(fake.calls.usageSince.at(-1)).toBe(startOfToday(now));
  });

  it('says when no mission has reported yet', async () => {
    renderApp({ client: fakeClient().client, path: '/' });

    const usage = await screen.findByRole('region', { name: 'Usage' });
    expect(within(usage).getByText("No mission has reported Claude's usage limits yet.")).toBeDefined();
    expect(within(usage).getByText('Today: 0 in · 0 out')).toBeDefined();
  });
});

describe('the token words', () => {
  it('shortens counts', () => {
    expect([980, 12_500, 1_250_000, 250_000].map(tokens)).toEqual(['980', '12.5k', '1.3M', '250k']);
  });
});
