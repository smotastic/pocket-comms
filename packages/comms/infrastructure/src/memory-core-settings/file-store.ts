import {
  MemoryCoreSettingsOutbound,
  MemoryCoreSettingsStoreError,
  type MemoryCoreInstanceFacts,
  type StoredMemoryCoreSetting,
} from '@pocket-comms/comms-application';
import { GIT_HOSTS, MEMORY_CORE_ACCESSES } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import * as Schema from 'effect/Schema';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadOrCreateKey, openSecret, sealSecret } from '../instance-settings/secret-box.js';

const KEY_FILE = 'settings.key';

// The memory core's setting as one JSON file in the settings folder, readable only by the
// service's user, with the owner's token sealed under the settings key (ADR 0028). An older file
// in the state folder, with the token as it is, moves here at the first load. A write goes to a
// temporary file that is renamed over the old one. A file that does not read is reported and left
// alone, so the owner's setting is never lost to a default. No error carries the file's content.

const FILE = 'memory-core.json';

const RemoteFile = Schema.Struct({
  // 1: the older file, with the token as it is; 2: the token sealed.
  version: Schema.Literals([1, 2]),
  host: Schema.Literals(GIT_HOSTS),
  url: Schema.String,
  access: Schema.Literals(MEMORY_CORE_ACCESSES),
  token: Schema.optional(Schema.String),
});

// A local memory core (spec 066) has no host, URL or token.
const LocalFile = Schema.Struct({ version: Schema.Literal(2), access: Schema.Literal('local') });

const StoredFile = Schema.Union([RemoteFile, LocalFile]);

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(StoredFile));

const codeOf = (error: unknown) =>
  error instanceof Error && 'code' in error ? error.code : undefined;

const failure = (reason: string) => new MemoryCoreSettingsStoreError({ reason });

export interface FileStoreOptions {
  /** The settings folder, such as `~/.config/pocket-comms`; it is created when missing. */
  readonly folder: string;
  /** The state folder, where an older file may still be. */
  readonly oldFolder?: string;
  /** What the instance offers the setting, from its configuration. */
  readonly facts?: MemoryCoreInstanceFacts;
}

const readText = (path: string) =>
  Effect.tryPromise(() => readFile(path, 'utf-8')).pipe(
    Effect.catch((error) =>
      codeOf(error.cause) === 'ENOENT'
        ? Effect.succeed(undefined)
        : Effect.fail(failure(`${FILE} cannot be read (${String(codeOf(error.cause))}).`)),
    ),
  );

/** The secret's name under the settings key, so the token opens only as this token. */
const TOKEN_NAME = 'memoryCoreToken';

export const layerFile = ({ folder, oldFolder, facts = {} }: FileStoreOptions) => {
  const path = join(folder, FILE);
  const keyOf = Effect.tryPromise(() => loadOrCreateKey(join(folder, KEY_FILE))).pipe(
    Effect.map(({ key }) => key),
    Effect.mapError((error) =>
      failure(`${KEY_FILE} cannot be read (${String(codeOf(error.cause))}).`),
    ),
  );

  const save = (stored: StoredMemoryCoreSetting) =>
    Effect.gen(function* () {
      if (stored.access === 'local') return yield* write(stored, undefined);
      const { token, ...setting } = stored;
      const key = yield* keyOf;
      yield* write(
        setting,
        token === undefined ? undefined : sealSecret(key, TOKEN_NAME, Redacted.value(token)),
      );
    }).pipe(Effect.withSpan('MemoryCoreSettings.save'));

  const write = (setting: object, sealed: string | undefined) =>
    Effect.tryPromise(async () => {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const file = { version: 2, ...setting, ...(sealed === undefined ? {} : { token: sealed }) };
      // A name of its own per save, so a slower earlier save never renames over a later one's file.
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(file), { encoding: 'utf-8', mode: 0o600 });
        await rename(temporary, path);
      } catch (error) {
        // The temporary file holds the token: it never stays behind.
        await rm(temporary, { force: true });
        throw error;
      }
    }).pipe(
      Effect.mapError((error) =>
        failure(`${FILE} cannot be written (${String(codeOf(error.cause))}).`),
      ),
    );

  /** Moves an older file of the state folder here, with its token sealed. */
  const moveOld = Effect.gen(function* () {
    if (oldFolder === undefined) return undefined;
    const oldPath = join(oldFolder, FILE);
    const text = yield* readText(oldPath);
    if (text === undefined) return undefined;
    const stored = decode(text);
    // Only the older remote file (version 1) lived in the state folder.
    if (Option.isNone(stored) || stored.value.version !== 1) {
      return yield* failure(`${FILE} in the state folder is not readable.`);
    }
    const { version: _version, token, ...setting } = stored.value;
    yield* save(token === undefined ? setting : { ...setting, token: Redacted.make(token) });
    yield* Effect.tryPromise(() => rm(oldPath, { force: true })).pipe(
      Effect.mapError(() => failure(`${FILE} in the state folder cannot be removed.`)),
    );
    yield* Effect.logInfo(`Moved ${FILE} from the state folder to the settings folder.`);
    return yield* readText(path);
  });

  const load = Effect.gen(function* () {
    const text = (yield* readText(path)) ?? (yield* moveOld);
    if (text === undefined) return Option.none<StoredMemoryCoreSetting>();
    const stored = decode(text);
    if (Option.isNone(stored)) return yield* failure(`${FILE} is not readable.`);
    if (stored.value.access === 'local') {
      return Option.some<StoredMemoryCoreSetting>({ access: 'local' });
    }
    const { version, token, ...setting } = stored.value;
    if (token === undefined) return Option.some<StoredMemoryCoreSetting>(setting);
    if (version === 1) return Option.some({ ...setting, token: Redacted.make(token) });
    const opened = openSecret(yield* keyOf, TOKEN_NAME, token);
    if (opened === undefined) {
      return yield* failure(
        `The token in ${FILE} cannot be read with the settings key; save the memory core again.`,
      );
    }
    return Option.some({ ...setting, token: Redacted.make(opened) });
  }).pipe(Effect.withSpan('MemoryCoreSettings.load'));

  return Layer.succeed(
    MemoryCoreSettingsOutbound,
    MemoryCoreSettingsOutbound.of({ facts, load, save }),
  );
};
