import { UsageInbound } from '@pocket-comms/comms-application';
import { CommsApi } from '@pocket-comms/comms-contract';
import * as Effect from 'effect/Effect';
import { HttpApiBuilder } from 'effect/http-api';
import { problems } from './problems.js';

/** Implements the `usage` group: an agent's usage, and the usage for the overview (spec 048). */
export const usageHandlers = HttpApiBuilder.group(
  CommsApi,
  'usage',
  Effect.fn(function* (handlers) {
    const usageInbound = yield* UsageInbound;

    return handlers
      .handle('agent', ({ params }) =>
        usageInbound.agent(params.agent).pipe(
          Effect.catchTags({
            AgentNotFoundError: problems.agentNotFound,
            MultiplexerUnavailableError: problems.herdrUnavailable,
            ConversationUnavailableError: problems.conversationUnavailable,
          }),
        ),
      )
      .handle('overall', ({ query }) =>
        usageInbound
          .overall(query.since)
          .pipe(Effect.catchTags({ MultiplexerUnavailableError: problems.herdrUnavailable })),
      );
  }),
);
