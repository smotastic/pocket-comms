import { describe, expect, it } from '@effect/vitest';
import { ModelSettingsOutbound, ModelSettingsStoreError } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { layerFile } from './file-store.js';

const folder = () => join(mkdtempSync(join(tmpdir(), 'comms-state-')), 'state');

const store = (path: string) =>
  ModelSettingsOutbound.pipe(Effect.provide(layerFile({ folder: path })));

describe('the model defaults file store', () => {
  it.effect('loads no defaults before the first save', () =>
    Effect.gen(function* () {
      expect(yield* (yield* store(folder())).load).toEqual({});
    }),
  );

  it.effect('loads what it saved, without the unset defaults, also after a restart', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* (yield* store(path)).save({ claude: 'opus', pi: undefined, missions: 'sonnet' });

      expect(yield* (yield* store(path)).load).toEqual({ claude: 'opus', missions: 'sonnet' });
      expect(JSON.parse(readFileSync(join(path, 'models.json'), 'utf-8'))).toEqual({
        version: 1,
        claude: 'opus',
        missions: 'sonnet',
      });
    }),
  );

  it.effect('reports a file that does not read and leaves it alone', () =>
    Effect.gen(function* () {
      const path = folder();
      mkdirSync(path, { recursive: true });
      writeFileSync(join(path, 'models.json'), '{"version":9}');

      const error = yield* (yield* store(path)).load.pipe(Effect.flip);

      expect(error).toBeInstanceOf(ModelSettingsStoreError);
      expect(readFileSync(join(path, 'models.json'), 'utf-8')).toBe('{"version":9}');
    }),
  );
});
