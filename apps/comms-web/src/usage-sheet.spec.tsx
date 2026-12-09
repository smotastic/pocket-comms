import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { keepPreviousData } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { OverallUsageView } from './comms-client.js';
import { usageQuery } from './comms-queries.js';
import { fakeClient, renderApp } from './testing.js';
import { startOfToday, tokens } from './usage-words.js';

const overview = {
  needsYou: [],
  groups: [],
};

const report = (now: number, fiveHour: number, sevenDay: number): OverallUsageView => ({
  limits: {
    at: now - 12 * 60_000,
    windows: [
      { name: 'five_hour', usedPercent: fiveHour, resetsAt: now + 3 * 3_600_000 },
      { name: 'seven_day', usedPercent: sevenDay, resetsAt: now + 4 * 86_400_000 },
    ],
  },
  today: { inputTokens: 2_400_000, outputTokens: 51_000, cost: { usd: 12.5, estimated: true } },
});

describe("the overview's usage chip (spec 050)", () => {
  it('shows the highest usage limit in the kicker, in the default tone below 80 %', async () => {
    const now = Date.now();
    renderApp({ client: fakeClient({ overview, usage: report(now, 42, 13.6) }).client, path: '/' });

    const chip = await screen.findByRole('button', { name: 'Usage, 5 hours at 42%' });
    expect(chip.textContent).toBe('5h 42%');
    expect(chip.getAttribute('data-tone')).toBe('default');
  });

  it('shows a usage limit of 80 % or more in the warning tone', async () => {
    const now = Date.now();
    renderApp({ client: fakeClient({ overview, usage: report(now, 31, 86) }).client, path: '/' });

    const chip = await screen.findByRole('button', { name: 'Usage, 7 days at 86%' });
    expect(chip.textContent).toBe('7d 86%');
    expect(chip.getAttribute('data-tone')).toBe('warning');
  });

  it("shows today's cost when no mission has reported the limits", async () => {
    renderApp({
      client: fakeClient({
        overview,
        usage: {
          today: { inputTokens: 10, outputTokens: 2, cost: { usd: 4.15, estimated: true } },
        },
      }).client,
      path: '/',
    });

    const chip = await screen.findByRole('button', { name: 'Usage, $4.15 today' });
    expect(chip.textContent).toBe('$4.15 today');
  });

  it("shows today's cost when the limits have reset since the report", async () => {
    renderApp({
      client: fakeClient({
        overview,
        usage: {
          limits: { at: Date.now(), windows: [] },
          today: { inputTokens: 10, outputTokens: 2, cost: { usd: 4.15, estimated: true } },
        },
      }).client,
      path: '/',
    });

    expect(await screen.findByRole('button', { name: 'Usage, $4.15 today' })).toBeDefined();
  });

  it('shows no chip without a usage limit and without a cost', async () => {
    const fake = fakeClient({ overview });
    renderApp({ client: fake.client, path: '/' });

    await screen.findByRole('heading', { level: 1, name: 'No agents are running' });
    await waitFor(() => expect(fake.calls.usageSince.length).toBeGreaterThan(0));
    // Let the answer reach the page before looking for the chip.
    await act(() => Promise.resolve());
    expect(screen.queryByRole('button', { name: /^Usage/u })).toBeNull();
  });

  it('keeps the chip while the usage of a new day loads', () => {
    const { client } = fakeClient();
    expect(usageQuery(client, 1).placeholderData).toBe(keepPreviousData);
  });

  it('leaves the usage out of the page itself', async () => {
    renderApp({ client: fakeClient({ overview, usage: report(Date.now(), 42, 13) }).client });

    await screen.findByRole('button', { name: 'Usage, 5 hours at 42%' });
    expect(screen.queryByRole('region', { name: 'Usage' })).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });
});

describe("the overview's usage sheet (spec 050, the words of spec 048)", () => {
  it("opens on a tap with Claude's limits from the newest report and today's usage", async () => {
    const now = Date.now();
    const fake = fakeClient({ overview, usage: report(now, 42, 13.6) });
    renderApp({ client: fake.client, path: '/' });

    await userEvent.click(await screen.findByRole('button', { name: 'Usage, 5 hours at 42%' }));

    const usage = await screen.findByRole('dialog', { name: 'Usage' });
    expect(within(usage).getByRole('progressbar', { name: 'Claude, 5 hours' })).toBeDefined();
    expect(within(usage).getByText('42% · resets in 3h')).toBeDefined();
    expect(within(usage).getByText('13% · resets in 4d')).toBeDefined();
    expect(within(usage).getByText('Reported by a mission 12m ago.')).toBeDefined();
    expect(within(usage).getByText('Today: 2.4M in · 51k out · $12.50 · estimated')).toBeDefined();
    expect(fake.calls.usageSince.at(-1)).toBe(startOfToday(now));

    await userEvent.click(within(usage).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Usage' })).toBeNull();
  });

  it('says when no mission has reported yet', async () => {
    renderApp({
      client: fakeClient({
        overview,
        usage: {
          today: { inputTokens: 10, outputTokens: 2, cost: { usd: 4.15, estimated: true } },
        },
      }).client,
      path: '/',
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Usage, $4.15 today' }));

    const usage = await screen.findByRole('dialog', { name: 'Usage' });
    expect(
      within(usage).getByText("No mission has reported Claude's usage limits yet."),
    ).toBeDefined();
    expect(within(usage).getByText('Today: 10 in · 2 out · $4.15 · estimated')).toBeDefined();
  });

  it('says when the limits have reset since the report', async () => {
    renderApp({
      client: fakeClient({
        overview,
        usage: {
          limits: { at: Date.now() - 60_000, windows: [] },
          today: { inputTokens: 10, outputTokens: 2, cost: { usd: 4.15, estimated: true } },
        },
      }).client,
      path: '/',
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Usage, $4.15 today' }));

    const usage = await screen.findByRole('dialog', { name: 'Usage' });
    expect(
      within(usage).getByText("Claude's limits have reset since the last report."),
    ).toBeDefined();
  });
});

describe('the token words', () => {
  it('shortens counts', () => {
    expect([980, 12_500, 1_250_000, 250_000].map(tokens)).toEqual(['980', '12.5k', '1.3M', '250k']);
  });
});
