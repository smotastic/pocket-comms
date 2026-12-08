import type { LocalMemoryCoreSetting, RemoteMemoryCoreSetting } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import type * as Option from 'effect/Option';
import type * as Redacted from 'effect/Redacted';
import type { MemoryCoreSettingsStoreError } from '../errors.js';

/** A memory core on a git host as kept: the setting and the owner's token, when it has one. */
export interface StoredRemoteSetting extends RemoteMemoryCoreSetting {
  readonly token?: Redacted.Redacted<string> | undefined;
}

/** The memory core's setting as kept: on a git host, or local (spec 066). */
export type StoredMemoryCoreSetting = StoredRemoteSetting | LocalMemoryCoreSetting;

/** What the instance offers the memory core's setting, from its configuration. */
export interface MemoryCoreInstanceFacts {
  /** `COMMS_MEMORY_CORE`, read only for the one-time copy of spec 056 (requirement 5). */
  readonly seedUrl?: string | undefined;
  /** The app's Gitea, such as `http://localhost:3000`, when the instance has one. */
  readonly appGiteaUrl?: string | undefined;
  /** The mission bot's token, when the instance has a mission bot. */
  readonly missionBotToken?: Redacted.Redacted<string> | undefined;
}

/** The memory core's setting (spec 056), kept across restarts; none until the first save. */
export class MemoryCoreSettingsOutbound extends Context.Service<
  MemoryCoreSettingsOutbound,
  {
    readonly facts: MemoryCoreInstanceFacts;
    readonly load: Effect.Effect<
      Option.Option<StoredMemoryCoreSetting>,
      MemoryCoreSettingsStoreError
    >;
    /** Keeps `setting` in place of the saved one. */
    readonly save: (
      setting: StoredMemoryCoreSetting,
    ) => Effect.Effect<void, MemoryCoreSettingsStoreError>;
  }
>()('comms/application/MemoryCoreSettingsOutbound') {}
