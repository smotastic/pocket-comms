import { ModelsInbound } from '@pocket-comms/comms-application';
import { CommsApi } from '@pocket-comms/comms-contract';
import * as Effect from 'effect/Effect';
import { HttpApiBuilder } from 'effect/http-api';
import { problems } from './problems.js';

/** Implements the `models` group: the model defaults and an agent's model (spec 048). */
export const modelsHandlers = HttpApiBuilder.group(
  CommsApi,
  'models',
  Effect.fn(function* (handlers) {
    const modelsInbound = yield* ModelsInbound;

    return handlers
      .handle('settings', () =>
        modelsInbound.settings.pipe(
          Effect.catchTags({ ModelSettingsStoreError: problems.modelSettingsUnavailable }),
        ),
      )
      .handle('saveDefaults', ({ payload }) =>
        modelsInbound.saveDefaults(payload).pipe(
          Effect.catchTags({
            InvalidInputError: problems.invalidInput,
            ModelSettingsStoreError: problems.modelSettingsUnavailable,
          }),
        ),
      )
      .handle('change', ({ params, payload }) =>
        modelsInbound.changeModel(params.agent, payload.model).pipe(
          Effect.catchTags({
            AgentNotFoundError: problems.agentNotFound,
            MultiplexerUnavailableError: problems.herdrUnavailable,
            MultiplexerRejectedError: problems.herdrRejected,
            ConversationUnavailableError: problems.conversationUnavailable,
            AgentBusyError: problems.agentBusy,
            InvalidInputError: problems.invalidInput,
          }),
        ),
      );
  }),
);
