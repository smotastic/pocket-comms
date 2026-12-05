import type { ModelDefaults } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import type { ModelSettingsStoreError } from '../errors.js';

/** The owner's model defaults (spec 048), kept across restarts; none set until the first save. */
export class ModelSettingsOutbound extends Context.Service<
  ModelSettingsOutbound,
  {
    readonly load: Effect.Effect<ModelDefaults, ModelSettingsStoreError>;
    /** Keeps `defaults` in place of the saved ones. */
    readonly save: (defaults: ModelDefaults) => Effect.Effect<void, ModelSettingsStoreError>;
  }
>()('comms/application/ModelSettingsOutbound') {}
