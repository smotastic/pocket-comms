import { DeliveredVoiceMessagesOutbound } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// The ids of the voice messages the home listener delivered (spec 070), in the state folder, so a
// pocket buddy's retry after a restart is still answered as delivered. Only the newest are kept.

const FILE = 'delivered-voice-messages.json';

export interface FileStoreOptions {
  /** The state folder. */
  readonly folder: string;
  /** How many ids to keep. Default 500. */
  readonly keep?: number;
}

const Stored = Schema.Struct({ version: Schema.Literal(1), ids: Schema.Array(Schema.String) });
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Stored));

export const layerFile = (options: FileStoreOptions) =>
  Layer.effect(
    DeliveredVoiceMessagesOutbound,
    Effect.gen(function* () {
      const keep = options.keep ?? 500;
      const path = join(options.folder, FILE);
      const text = yield* Effect.promise(() => readFile(path, 'utf-8').catch(() => ''));
      const ids: Array<string> = [
        ...decode(text).pipe((found) => (found._tag === 'Some' ? found.value.ids : [])),
      ];

      const write = Effect.tryPromise(async () => {
        await mkdir(options.folder, { recursive: true });
        const next = `${path}.${process.pid}.tmp`;
        await writeFile(next, `${JSON.stringify({ version: 1, ids })}\n`, { mode: 0o600 });
        await rename(next, path);
      }).pipe(
        // A lost write only means a retry after a restart is sent again; the delivery stands.
        Effect.catch((error) =>
          Effect.logWarning('The delivered voice messages cannot be kept.', error),
        ),
      );

      return {
        has: (id) => Effect.sync(() => ids.includes(id)),
        remember: (id) =>
          Effect.suspend(() => {
            if (ids.includes(id)) return Effect.void;
            ids.push(id);
            ids.splice(0, Math.max(0, ids.length - keep));
            return write;
          }),
      };
    }),
  );
