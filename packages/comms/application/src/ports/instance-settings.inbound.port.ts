import type { InvalidInputError } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type {
  InstanceSettingsChangeDto,
  InstanceSettingsDto,
} from '../dto/instance-settings.dto.js';
import type { InstanceSettingsStoreError, RestartUnavailableError } from '../errors.js';
import { makeInstanceSettings } from '../use-cases/instance-settings.use-case.js';

// The inbound port of the instance's settings (ADR 0028): the Settings screen reads and changes
// them, and restarts the server for the settings that need it.

export class InstanceSettingsInbound extends Context.Service<
  InstanceSettingsInbound,
  {
    readonly read: Effect.Effect<InstanceSettingsDto>;
    readonly change: (
      input: InstanceSettingsChangeDto,
    ) => Effect.Effect<InstanceSettingsDto, InvalidInputError | InstanceSettingsStoreError>;
    readonly restart: Effect.Effect<void, RestartUnavailableError>;
  }
>()('comms/application/InstanceSettingsInbound') {
  static readonly layer = Layer.effect(InstanceSettingsInbound, makeInstanceSettings);
}
