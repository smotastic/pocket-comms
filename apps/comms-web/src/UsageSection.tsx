import { ProgressBar, SectionHeader, Stack, Text } from '@smotastic/pocket-design';
import { useQuery } from '@tanstack/react-query';
import type { CommsClient } from './comms-client.js';
import { usageQuery } from './comms-queries.js';
import { ago } from './since.js';
import { costWords, resetsIn, startOfToday, tokenWords, windowLabel } from './usage-words.js';

/**
 * The overview's usage (spec 048): Claude's usage limits as the newest mission status line
 * reported them, and today's tokens and cost over the live agents.
 */
export const UsageSection = ({ client, now }: { readonly client: CommsClient; readonly now: number }) => {
  const usage = useQuery(usageQuery(client, startOfToday(now)));
  const data = usage.data;
  if (data === undefined) return null;
  const limits = data.limits ?? undefined;
  const cost = costWords(data.today.cost);
  return (
    <section aria-label="Usage">
      <Stack gap="sm">
        <SectionHeader title="Usage" />
        {limits === undefined ? (
          <Text size="sm" tone="muted">
            No mission has reported Claude&apos;s usage limits yet.
          </Text>
        ) : (
          <Stack gap="xs">
            {limits.windows.length === 0 ? (
              <Text size="sm" tone="muted">
                Claude&apos;s limits have reset since the last report.
              </Text>
            ) : (
              limits.windows.map((window) => (
                <ProgressBar
                  key={window.name}
                  label={`Claude, ${windowLabel(window.name)}`}
                  value={Math.min(100, window.usedPercent)}
                  valueLabel={`${Math.floor(window.usedPercent)}% · resets ${resetsIn(window, now)}`}
                />
              ))
            )}
            <Text size="sm" tone="muted">
              Reported by a mission {ago(limits.at, now)}.
            </Text>
          </Stack>
        )}
        <Text size="sm">
          Today: {tokenWords(data.today)}
          {cost === undefined ? '' : ` · ${cost}`}
        </Text>
      </Stack>
    </section>
  );
};
