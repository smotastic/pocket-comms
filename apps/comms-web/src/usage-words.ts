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

const dollars = (usd: number): string => (usd < 0.01 && usd > 0 ? '< $0.01' : `$${usd.toFixed(2)}`);

/** A cost in dollars, "estimated" when Comms worked it out; none without a price. */
export const costWords = (cost: Cost): string | undefined => {
  if (cost === undefined || cost === null) return undefined;
  const usd = dollars(cost.usd);
  return cost.estimated ? `${usd} · estimated` : usd;
};

/** Tokens in and out, as one line. */
export const tokenWords = (usage: Pick<AgentUsageView, 'inputTokens' | 'outputTokens'>): string =>
  `${tokens(usage.inputTokens)} in · ${tokens(usage.outputTokens)} out`;

const WINDOW_LABELS: Record<string, string> = { five_hour: '5 hours', seven_day: '7 days' };

/** The name of one of Claude's limit windows. */
export const windowLabel = (name: string): string =>
  WINDOW_LABELS[name] ?? name.replaceAll('_', ' ');

const SHORT_WINDOWS: Record<string, string> = { five_hour: '5h', seven_day: '7d' };

/** The short name of one of Claude's limit windows, as the usage chip shows it (spec 050). */
export const shortWindow = (name: string): string => SHORT_WINDOWS[name] ?? windowLabel(name);

type Window = NonNullable<OverallUsageView['limits']>['windows'][number];

/** What the overview's kicker shows of the usage (spec 050). */
export interface UsageChip {
  readonly label: string;
  readonly accessibleLabel: string;
  readonly tone: 'default' | 'warning';
}

/** From this percent on, a usage limit window shows in the warning tone. */
const WARNING_PERCENT = 80;

/**
 * The usage chip: the usage limit window with the highest percent, or today's cost when no window
 * is known; none without either.
 */
export const usageChip = (usage: OverallUsageView): UsageChip | undefined => {
  const windows = usage.limits?.windows ?? [];
  const top = windows.reduce<Window | undefined>(
    (highest, window) =>
      highest === undefined || window.usedPercent > highest.usedPercent ? window : highest,
    undefined,
  );
  if (top !== undefined) {
    const percent = Math.floor(top.usedPercent);
    return {
      label: `${shortWindow(top.name)} ${String(percent)}%`,
      accessibleLabel: `Usage, ${windowLabel(top.name)} at ${String(percent)}%`,
      tone: top.usedPercent >= WARNING_PERCENT ? 'warning' : 'default',
    };
  }
  const cost = usage.today.cost;
  if (cost === undefined || cost === null) return undefined;
  const today = `${dollars(cost.usd)} today`;
  return { label: today, accessibleLabel: `Usage, ${today}`, tone: 'default' };
};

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
