import { IconButton, ProgressBar, Sheet, SheetHeader, Stack, Text } from '@smotastic/pocket-design';
import type { OverallUsageView } from './comms-client.js';
import { ago } from './since.js';
import { costWords, resetsIn, tokenWords, windowLabel } from './usage-words.js';

export interface UsageSheetProps {
  readonly usage: OverallUsageView;
  readonly now: number;
  readonly open: boolean;
  readonly onClose: () => void;
}

/**
 * The overview's usage sheet (spec 050), opened from the usage chip in the kicker: Claude's usage
 * limits as the newest mission status line reported them, and today's tokens and cost over the
 * live agents, in the words of spec 048.
 */
export const UsageSheet = ({ usage, now, open, onClose }: UsageSheetProps) => {
  const limits = usage.limits ?? undefined;
  const cost = costWords(usage.today.cost);
  return (
    <Sheet
      open={open}
      label="Usage"
      bodyLabel="Usage details"
      onClose={onClose}
      header={
        <SheetHeader title="Usage">
          <IconButton icon="close" label="Close" onClick={onClose} />
        </SheetHeader>
      }
    >
      <Stack gap="sm">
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
          Today: {tokenWords(usage.today)}
          {cost === undefined ? '' : ` · ${cost}`}
        </Text>
      </Stack>
    </Sheet>
  );
};
