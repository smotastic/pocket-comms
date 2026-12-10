import { describe, expect, it } from '@effect/vitest';
import { DeliveredVoiceMessagesOutbound } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { layerFile } from './file-store.js';

const folder = () => mkdtempSync(join(tmpdir(), 'comms-delivered-'));

const store = (path: string, keep?: number) =>
  DeliveredVoiceMessagesOutbound.pipe(
    Effect.provide(layerFile({ folder: path, ...(keep === undefined ? {} : { keep }) })),
  );

describe('the delivered voice messages file (spec 070)', () => {
  it.effect('remembers an id across a new store', () =>
    Effect.gen(function* () {
      const path = folder();
      const first = yield* store(path);
      expect(yield* first.has('a')).toBe(false);
      yield* first.remember('a');
      expect(yield* (yield* store(path)).has('a')).toBe(true);
    }),
  );

  it.effect('keeps only the newest ids', () =>
    Effect.gen(function* () {
      const path = folder();
      const delivered = yield* store(path, 2);
      for (const id of ['a', 'b', 'c']) yield* delivered.remember(id);
      const again = yield* store(path, 2);
      expect(yield* again.has('a')).toBe(false);
      expect(yield* again.has('c')).toBe(true);
      expect(
        JSON.parse(readFileSync(join(path, 'delivered-voice-messages.json'), 'utf-8')),
      ).toEqual({ version: 1, ids: ['b', 'c'] });
    }),
  );

  it.effect('starts empty from a damaged file', () =>
    Effect.gen(function* () {
      const path = folder();
      writeFileSync(join(path, 'delivered-voice-messages.json'), '{nope');
      expect(yield* (yield* store(path)).has('a')).toBe(false);
    }),
  );
});
