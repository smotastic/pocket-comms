import { describe, expect, it } from '@effect/vitest';
import {
  MemoryCoreSettingsOutbound,
  MemoryCoreSettingsStoreError,
} from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { layerFile } from './file-store.js';

const folder = () => join(mkdtempSync(join(tmpdir(), 'comms-state-')), 'state');

const store = (path: string) =>
  MemoryCoreSettingsOutbound.pipe(Effect.provide(layerFile({ folder: path })));

describe('the memory core setting file store', () => {
  it.effect('loads nothing before the first save', () =>
    Effect.gen(function* () {
      expect(Option.isNone(yield* (yield* store(folder())).load)).toBe(true);
    }),
  );

  it.effect('keeps the setting and the token in a file only its user can read', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* (yield* store(path)).save({
        host: 'github',
        url: 'https://github.com/a/b.git',
        access: 'token',
        token: Redacted.make('ghp_secret'),
      });

      const loaded = yield* (yield* store(path)).load;
      const setting = Option.getOrThrow(loaded);
      expect({ ...setting, token: setting.token && Redacted.value(setting.token) }).toEqual({
        host: 'github',
        url: 'https://github.com/a/b.git',
        access: 'token',
        token: 'ghp_secret',
      });
      const file = join(path, 'memory-core.json');
      expect(JSON.parse(readFileSync(file, 'utf-8'))).toEqual({
        version: 1,
        host: 'github',
        url: 'https://github.com/a/b.git',
        access: 'token',
        token: 'ghp_secret',
      });
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }),
  );

  it.effect('keeps the mission bot setting without a token', () =>
    Effect.gen(function* () {
      const path = folder();
      const setting = {
        host: 'gitea',
        url: 'http://localhost:3000/me/memory-core.git',
        access: 'mission-bot',
      } as const;
      yield* (yield* store(path)).save(setting);

      expect(Option.getOrThrow(yield* (yield* store(path)).load)).toEqual(setting);
    }),
  );

  it.effect('reports a file that does not read, without the token, and leaves it alone', () =>
    Effect.gen(function* () {
      const path = folder();
      mkdirSync(path, { recursive: true });
      const bad = '{"version":1,"host":"svn","token":"ghp_secret"}';
      writeFileSync(join(path, 'memory-core.json'), bad);

      const error = yield* (yield* store(path)).load.pipe(Effect.flip);

      expect(error).toBeInstanceOf(MemoryCoreSettingsStoreError);
      expect(error.reason).not.toContain('ghp_secret');
      expect(readFileSync(join(path, 'memory-core.json'), 'utf-8')).toBe(bad);
    }),
  );
});
