import { ModelSettingsOutbound, ModelSettingsStoreError } from '@pocket-comms/comms-application';
import type { ModelDefaults } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// The owner's model defaults (spec 048) as one JSON file in the server's state folder. A write goes
// to a temporary file that is renamed over the old one. A file that does not read is reported and
// a read leaves it alone, so the owner's defaults are never lost to a default.

const FILE = 'models.json';

const StoredFile = Schema.Struct({
  version: Schema.Literal(1),
  claude: Schema.optional(Schema.String),
  pi: Schema.optional(Schema.String),
  missions: Schema.optional(Schema.String),
  brainstorm: Schema.optional(Schema.String),
});

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(StoredFile));

const codeOf = (error: unknown) =>
  error instanceof Error && 'code' in error ? error.code : undefined;

const failure = (reason: string) => new ModelSettingsStoreError({ reason });

export interface FileStoreOptions {
  /** The server's state folder, such as `~/.pocket-comms`; it is created when missing. */
  readonly folder: string;
}

export const layerFile = ({ folder }: FileStoreOptions) => {
  const path = join(folder, FILE);

  const load = Effect.gen(function* () {
    const text = yield* Effect.tryPromise(() => readFile(path, 'utf-8')).pipe(
      Effect.catch((error) =>
        codeOf(error.cause) === 'ENOENT'
          ? Effect.succeed(undefined)
          : Effect.fail(failure(`${FILE} cannot be read: ${String(error.cause)}`)),
      ),
    );
    if (text === undefined) return {} satisfies ModelDefaults;
    const stored = decode(text);
    if (Option.isNone(stored)) return yield* failure(`${FILE} is not readable`);
    const { version: _version, ...defaults } = stored.value;
    return defaults satisfies ModelDefaults;
  }).pipe(Effect.withSpan('ModelSettings.load'));

  const save = (defaults: ModelDefaults) =>
    Effect.tryPromise(async () => {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      // An unset default is left out, so the file holds only what the owner chose.
      const file = JSON.parse(JSON.stringify({ version: 1, ...defaults })) as unknown;
      // A name of its own per save, so a slower earlier save never renames over a later one's file.
      const temporary = `${path}.${randomUUID()}.tmp`;
      await writeFile(temporary, JSON.stringify(file), { encoding: 'utf-8', mode: 0o600 });
      await rename(temporary, path);
    }).pipe(
      Effect.mapError((error) => failure(`${FILE} cannot be written: ${String(error.cause)}`)),
      Effect.withSpan('ModelSettings.save'),
    );

  return Layer.succeed(ModelSettingsOutbound, ModelSettingsOutbound.of({ load, save }));
};
