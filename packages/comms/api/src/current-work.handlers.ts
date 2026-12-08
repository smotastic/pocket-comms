import { CurrentWorkInbound } from '@pocket-comms/comms-application';
import { CommsApi } from '@pocket-comms/comms-contract';
import * as Effect from 'effect/Effect';
import { HttpApiBuilder } from 'effect/http-api';
import { problems } from './problems.js';

/** Implements the `currentWork` group: an agent's issue and attached pull requests (spec 068). */
export const currentWorkHandlers = HttpApiBuilder.group(
  CommsApi,
  'currentWork',
  Effect.fn(function* (handlers) {
    const currentWorkInbound = yield* CurrentWorkInbound;

    return handlers.handle('find', ({ params }) =>
      currentWorkInbound.find(params.agent).pipe(
        Effect.catchTags({
          AgentNotFoundError: problems.agentNotFound,
          MultiplexerUnavailableError: problems.herdrUnavailable,
          PullRequestsStoreError: problems.pullRequestsUnavailable,
        }),
      ),
    );
  }),
);
