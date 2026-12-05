import type { AgentUsageView, OverallUsageView } from './comms-client.js';

// How the app words usage (spec 048): short token counts, dollars, and Claude's limit windows.

/** A token count as the app shows it: "980", "12.5k" or "1.2M". */
export const tokens = (count: number): string => {
  if (count < 1000) return String(count);
  if (count < 1_000_000) return `${trim(count / 1000)}k`;
  return `${trim(count / 1_000_000)}M`;
};

const trim = (value: number) =>
  value >= 100 ? value.toFixed(0) : value.toFixed(1).replace(/\.0$/u, '');

type Cost = AgentUsageView['cost'];

/** A cost in dollars, "estimated" when Comms worked it out; none without a price. */
export const costWords = (cost: Cost): string | undefined => {
  if (cost === undefined || cost === null) return undefined;
  const usd = cost.usd < 0.01 && cost.usd > 0 ? '< $0.01' : `$${cost.usd.toFixed(2)}`;
  return cost.estimated ? `${usd} · estimated` : usd;
};

/** Tokens in and out, as one line. */
export const tokenWords = (usage: Pick<AgentUsageView, 'inputTokens' | 'outputTokens'>): string =>
  `${tokens(usage.inputTokens)} in · ${tokens(usage.outputTokens)} out`;

const WINDOW_LABELS: Record<string, string> = { five_hour: '5 hours', seven_day: '7 days' };

/** The name of one of Claude's limit windows. */
export const windowLabel = (name: string): string =>
  WINDOW_LABELS[name] ?? name.replaceAll('_', ' ');

type Window = NonNullable<OverallUsageView['limits']>['windows'][number];

/** When a limit window resets, as "in 3h", "in 12m" or "now". */
export const resetsIn = (window: Window, now: number): string => {
  const minutes = Math.max(0, Math.round((window.resetsAt - now) / 60_000));
  if (minutes < 1) return 'now';
  if (minutes < 60) return `in ${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `in ${hours}h`;
  return `in ${Math.round(hours / 24)}d`;
};

/** The start of today on this device, in epoch milliseconds. */
export const startOfToday = (now: number): number => {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
};
