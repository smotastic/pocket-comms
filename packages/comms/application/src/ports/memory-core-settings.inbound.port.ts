import type { InvalidInputError } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type {
  MemoryCoreSettingInputDto,
  MemoryCoreSettingsDto,
} from '../dto/memory-core-settings.dto.js';
import type {
  GitHostRefusedError,
  MemoryCoreError,
  MemoryCoreMoveRefusedError,
  MemoryCoreSettingsStoreError,
} from '../errors.js';
import { makeMemoryCoreSettings } from '../use-cases/memory-core-settings.use-case.js';

// The inbound port of the memory core's setting (spec 056): the git host, the repository and the
// access the owner chooses in Settings. Its layer starts the memory core with the saved setting.

export class MemoryCoreSettingsInbound extends Context.Service<
  MemoryCoreSettingsInbound,
  {
    readonly settings: Effect.Effect<MemoryCoreSettingsDto>;
    /** Checks the setting with its git host and git, and keeps it only when every check passes. */
    readonly save: (
      input: MemoryCoreSettingInputDto,
    ) => Effect.Effect<
      MemoryCoreSettingsDto,
      | InvalidInputError
      | GitHostRefusedError
      | MemoryCoreError
      | MemoryCoreMoveRefusedError
      | MemoryCoreSettingsStoreError
    >;
    /** Hands the memory core the saved setting again, after the forge's settings changed. */
    readonly refresh: Effect.Effect<void>;
  }
>()('comms/application/MemoryCoreSettingsInbound') {
  static readonly layer = Layer.effect(MemoryCoreSettingsInbound, makeMemoryCoreSettings);
}
