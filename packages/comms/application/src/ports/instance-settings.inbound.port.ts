import type { InvalidInputError } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type {
  BuddyTokensDto,
  InstanceSettingsChangeDto,
  InstanceSettingsDto,
  MadeBuddyTokenDto,
  MadeToolTokenDto,
  MissionBotTokensDto,
  ToolTokensDto,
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
    /** The mission bot's tokens per forge host (spec 067); never a token. */
    readonly botTokens: Effect.Effect<MissionBotTokensDto>;
    readonly replaceBotToken: (
      host: string,
      token: string,
    ) => Effect.Effect<MissionBotTokensDto, InvalidInputError | InstanceSettingsStoreError>;
    readonly removeBotToken: (
      host: string,
    ) => Effect.Effect<MissionBotTokensDto, InvalidInputError | InstanceSettingsStoreError>;
    /** The buddy tokens by name (spec 070); never a token. */
    readonly buddyTokens: Effect.Effect<BuddyTokensDto>;
    /** Makes a buddy token with a new name and answers it this once. */
    readonly makeBuddyToken: (
      name: string,
    ) => Effect.Effect<MadeBuddyTokenDto, InvalidInputError | InstanceSettingsStoreError>;
    readonly revokeBuddyToken: (
      name: string,
    ) => Effect.Effect<BuddyTokensDto, InvalidInputError | InstanceSettingsStoreError>;
    /** The tool tokens by name; never a token. */
    readonly toolTokens: Effect.Effect<ToolTokensDto>;
    /** Makes a tool token with a new name and answers it this once. */
    readonly makeToolToken: (
      name: string,
    ) => Effect.Effect<MadeToolTokenDto, InvalidInputError | InstanceSettingsStoreError>;
    readonly revokeToolToken: (
      name: string,
    ) => Effect.Effect<ToolTokensDto, InvalidInputError | InstanceSettingsStoreError>;
  }
>()('comms/application/InstanceSettingsInbound') {
  static readonly layer = Layer.effect(InstanceSettingsInbound, makeInstanceSettings);
}
