import type { LimitReport, Usage } from '@pocket-comms/comms-domain';

/** An agent's model and usage over its conversation (spec 048). */
export type AgentUsageDto = Usage;

/** Claude's usage limits from the newest mission report, and today's usage over the live agents. */
export interface OverallUsageDto {
  readonly limits: LimitReport | undefined;
  readonly today: Omit<Usage, 'model'>;
}
