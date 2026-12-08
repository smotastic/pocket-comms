import { describe, expect, it } from '@effect/vitest';
import {
  MemoryCoreSettingsOutbound,
  MemoryCoreSettingsStoreError,
  type StoredMemoryCoreSetting,
} from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { layerFile } from './file-store.js';

/** The value of a kept token; a local setting has none. */
const tokenOf = (setting: StoredMemoryCoreSetting) =>
  'token' in setting && setting.token !== undefined ? Redacted.value(setting.token) : undefined;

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
      expect({ ...setting, token: tokenOf(setting) }).toEqual({
        host: 'github',
        url: 'https://github.com/a/b.git',
        access: 'token',
        token: 'ghp_secret',
      });
      const file = join(path, 'memory-core.json');
      const text = readFileSync(file, 'utf-8');
      expect(text).not.toContain('ghp_secret');
      expect(JSON.parse(text)).toMatchObject({ version: 2, host: 'github', access: 'token' });
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }),
  );

  it.effect('keeps a local memory core with only its access', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* (yield* store(path)).save({ access: 'local' });

      expect(Option.getOrThrow(yield* (yield* store(path)).load)).toEqual({ access: 'local' });
      expect(JSON.parse(readFileSync(join(path, 'memory-core.json'), 'utf-8'))).toEqual({
        version: 2,
        access: 'local',
      });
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

  it.effect('moves an older file of the state folder here, with its token sealed', () =>
    Effect.gen(function* () {
      const path = folder();
      const old = folder();
      mkdirSync(old, { recursive: true });
      const older = {
        version: 1,
        host: 'github',
        url: 'https://github.com/a/b.git',
        access: 'token',
        token: 'ghp_old',
      };
      writeFileSync(join(old, 'memory-core.json'), JSON.stringify(older));

      const settings = yield* MemoryCoreSettingsOutbound.pipe(
        Effect.provide(layerFile({ folder: path, oldFolder: old })),
      );
      const setting = Option.getOrThrow(yield* settings.load);
      expect(tokenOf(setting)).toBe('ghp_old');
      expect(existsSync(join(old, 'memory-core.json'))).toBe(false);
      expect(readFileSync(join(path, 'memory-core.json'), 'utf-8')).not.toContain('ghp_old');
    }),
  );

  it.effect('reports a token that does not open with the settings key', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* (yield* store(path)).save({
        host: 'github',
        url: 'https://github.com/a/b.git',
        access: 'token',
        token: Redacted.make('ghp_secret'),
      });
      rmSync(join(path, 'settings.key'));

      const error = yield* (yield* store(path)).load.pipe(Effect.flip);
      expect(error.reason).toContain('settings key');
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
