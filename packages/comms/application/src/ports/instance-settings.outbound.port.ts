import type { PlainSettingKey, SecretSettingKey } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import type * as Redacted from 'effect/Redacted';
import type * as Stream from 'effect/Stream';
import type { InstanceSettingsStoreError } from '../errors.js';

/** The instance's settings as kept in the settings folder (ADR 0028). */
export interface StoredInstanceSettings {
  /** The plain settings that are set, already validated. */
  readonly values: Readonly<Partial<Record<PlainSettingKey, string>>>;
  /** The secrets that are set and decrypt. */
  readonly secrets: Readonly<Partial<Record<SecretSettingKey, Redacted.Redacted<string>>>>;
  /** The secrets that are kept but do not decrypt, such as after a lost settings key. */
  readonly unreadable: ReadonlyArray<SecretSettingKey>;
  /** The mission bot's tokens that decrypt, by forge host (spec 067). */
  readonly botTokens: Readonly<Record<string, Redacted.Redacted<string>>>;
  /** The forge hosts whose mission bot token is kept but does not decrypt. */
  readonly unreadableBotTokens: ReadonlyArray<string>;
  /** The buddy tokens that decrypt, by name (spec 070). */
  readonly buddyTokens: Readonly<Record<string, Redacted.Redacted<string>>>;
  /** The names of the buddy tokens that are kept but do not decrypt. */
  readonly unreadableBuddyTokens: ReadonlyArray<string>;
  /** The tool tokens that decrypt, by name: an outside agent's server sends one to /mcp. */
  readonly toolTokens: Readonly<Record<string, Redacted.Redacted<string>>>;
  /** The names of the tool tokens that are kept but do not decrypt. */
  readonly unreadableToolTokens: ReadonlyArray<string>;
  /** Why the settings file does not read, when it does not; its settings then use the defaults. */
  readonly problem: string | undefined;
}

/** A change of the settings: a value sets a setting, `null` removes it; others stay as they are. */
export interface InstanceSettingsChange {
  readonly values?: Readonly<Partial<Record<PlainSettingKey, string | null>>>;
  readonly secrets?: Readonly<Partial<Record<SecretSettingKey, Redacted.Redacted<string> | null>>>;
  /** Mission bot tokens by forge host, already validated: a token sets one, `null` removes it. */
  readonly botTokens?: Readonly<Record<string, Redacted.Redacted<string> | null>>;
  /** Buddy tokens by name, already validated: a token sets one, `null` revokes it (spec 070). */
  readonly buddyTokens?: Readonly<Record<string, Redacted.Redacted<string> | null>>;
  /** Tool tokens by name, already validated: a token sets one, `null` revokes it. */
  readonly toolTokens?: Readonly<Record<string, Redacted.Redacted<string> | null>>;
}

/** The instance's settings, kept across restarts; adapters follow `changes` to apply them live. */
export class InstanceSettingsOutbound extends Context.Service<
  InstanceSettingsOutbound,
  {
    /** The home folder the settings' defaults are below. */
    readonly home: string;
    readonly current: Effect.Effect<StoredInstanceSettings>;
    /** The current settings first, then each saved one. */
    readonly changes: Stream.Stream<StoredInstanceSettings>;
    /** Keeps `change`; the values must be validated already. */
    readonly save: (
      change: InstanceSettingsChange,
    ) => Effect.Effect<StoredInstanceSettings, InstanceSettingsStoreError>;
  }
>()('comms/application/InstanceSettingsOutbound') {}
