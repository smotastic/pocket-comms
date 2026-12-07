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

// The memory core's setting (spec 056) as one JSON file in the server's state folder, readable only
// by the service's user: it holds the owner's token as it is. A write goes to a temporary file that
// is renamed over the old one. A file that does not read is reported and left alone, so the owner's
// setting is never lost to a default. No error carries the file's content.

const FILE = 'memory-core.json';

const StoredFile = Schema.Struct({
  version: Schema.Literal(1),
  host: Schema.Literals(GIT_HOSTS),
  url: Schema.String,
  access: Schema.Literals(MEMORY_CORE_ACCESSES),
  token: Schema.optional(Schema.String),
});

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(StoredFile));

const codeOf = (error: unknown) =>
  error instanceof Error && 'code' in error ? error.code : undefined;

const failure = (reason: string) => new MemoryCoreSettingsStoreError({ reason });

export interface FileStoreOptions {
  /** The server's state folder, such as `~/.pocket-comms`; it is created when missing. */
  readonly folder: string;
  /** What the instance offers the setting, from its configuration. */
  readonly facts?: MemoryCoreInstanceFacts;
}

export const layerFile = ({ folder, facts = {} }: FileStoreOptions) => {
  const path = join(folder, FILE);

  const load = Effect.gen(function* () {
    const text = yield* Effect.tryPromise(() => readFile(path, 'utf-8')).pipe(
      Effect.catch((error) =>
        codeOf(error.cause) === 'ENOENT'
          ? Effect.succeed(undefined)
          : Effect.fail(failure(`${FILE} cannot be read (${String(codeOf(error.cause))}).`)),
      ),
    );
    if (text === undefined) return Option.none<StoredMemoryCoreSetting>();
    const stored = decode(text);
    if (Option.isNone(stored)) return yield* failure(`${FILE} is not readable.`);
    const { version: _version, token, ...setting } = stored.value;
    return Option.some<StoredMemoryCoreSetting>(
      token === undefined ? setting : { ...setting, token: Redacted.make(token) },
    );
  }).pipe(Effect.withSpan('MemoryCoreSettings.load'));

  const save = ({ token, ...setting }: StoredMemoryCoreSetting) =>
    Effect.tryPromise(async () => {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const file = {
        version: 1,
        ...setting,
        ...(token === undefined ? {} : { token: Redacted.value(token) }),
      };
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
      Effect.withSpan('MemoryCoreSettings.save'),
    );

  return Layer.succeed(
    MemoryCoreSettingsOutbound,
    MemoryCoreSettingsOutbound.of({ facts, load, save }),
  );
};
