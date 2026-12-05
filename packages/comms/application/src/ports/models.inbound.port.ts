import type { InvalidInputError, ModelDefaults } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { ModelSettingsDto } from '../dto/models.dto.js';
import type {
  AgentBusyError,
  AgentNotFoundError,
  ConversationUnavailableError,
  ModelSettingsStoreError,
  MultiplexerRejectedError,
  MultiplexerUnavailableError,
} from '../errors.js';
import { makeModels } from '../use-cases/models.use-case.js';

// The inbound port of the models resource (spec 048): the defaults of Settings, and the model of a
// running agent.

export class ModelsInbound extends Context.Service<
  ModelsInbound,
  {
    readonly settings: Effect.Effect<ModelSettingsDto, ModelSettingsStoreError>;
    readonly saveDefaults: (
      defaults: ModelDefaults,
    ) => Effect.Effect<ModelSettingsDto, InvalidInputError | ModelSettingsStoreError>;
    readonly changeModel: (
      ref: string,
      model: string,
    ) => Effect.Effect<
      void,
      | AgentNotFoundError
      | MultiplexerUnavailableError
      | MultiplexerRejectedError
      | ConversationUnavailableError
      | AgentBusyError
      | InvalidInputError
    >;
  }
>()('comms/application/ModelsInbound') {
  static readonly layer = Layer.effect(ModelsInbound, makeModels);
}
