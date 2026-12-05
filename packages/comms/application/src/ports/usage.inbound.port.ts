import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { AgentUsageDto, OverallUsageDto } from '../dto/usage.dto.js';
import type {
  AgentNotFoundError,
  ConversationUnavailableError,
  MultiplexerUnavailableError,
} from '../errors.js';
import { makeUsage } from '../use-cases/usage.use-case.js';

// The inbound port of the usage resource (spec 048): an agent's model and usage, and the usage
// limits and today's usage for the overview.

export class UsageInbound extends Context.Service<
  UsageInbound,
  {
    readonly agent: (
      ref: string,
    ) => Effect.Effect<
      AgentUsageDto,
      AgentNotFoundError | MultiplexerUnavailableError | ConversationUnavailableError
    >;
    /** Today's usage counts the answers at or after `since`, in epoch milliseconds. */
    readonly overall: (
      since: number,
    ) => Effect.Effect<OverallUsageDto, MultiplexerUnavailableError>;
  }
>()('comms/application/UsageInbound') {
  static readonly layer = Layer.effect(UsageInbound, makeUsage);
}
