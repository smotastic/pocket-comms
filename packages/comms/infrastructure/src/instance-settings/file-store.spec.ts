import { describe, expect, it } from '@effect/vitest';
import { InstanceSettingsOutbound } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Redacted from 'effect/Redacted';
import * as Stream from 'effect/Stream';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { layerFile, openInstanceSettings, type ImportSource } from './file-store.js';

const folder = () => join(mkdtempSync(join(tmpdir(), 'comms-settings-')), 'pocket-comms');

const store = (path: string, importFrom?: ImportSource) =>
  InstanceSettingsOutbound.pipe(
    Effect.provide(layerFile({ folder: path, ...(importFrom ? { importFrom } : {}) })),
  );

const filesOf = (path: string) =>
  readdirSync(path).map((name) => readFileSync(join(path, name), 'utf-8'));

const secretOf = (value: Redacted.Redacted<string> | undefined) =>
  value === undefined ? undefined : Redacted.value(value);

describe('the instance settings file store', () => {
  it.effect('starts with no settings in a folder only its user can open', () =>
    Effect.gen(function* () {
      const path = folder();
      const current = yield* (yield* store(path)).current;
      expect(current).toEqual({ values: {}, secrets: {}, unreadable: [], problem: undefined });
      expect(statSync(path).mode & 0o777).toBe(0o700);
      expect(existsSync(join(path, 'settings.json'))).toBe(true);
    }),
  );

  it.effect('keeps values and secrets across a new store, with no secret as plain text', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* (yield* store(path)).save({
        values: { port: '4500', giteaUrl: 'http://localhost:3000' },
        secrets: { giteaToken: Redacted.make('gitea-secret-token') },
      });

      const current = yield* (yield* store(path)).current;
      expect(current.values).toEqual({ port: '4500', giteaUrl: 'http://localhost:3000' });
      expect(secretOf(current.secrets.giteaToken)).toBe('gitea-secret-token');
      for (const text of filesOf(path)) expect(text).not.toContain('gitea-secret-token');
      for (const name of readdirSync(path)) {
        expect(statSync(join(path, name)).mode & 0o777).toBe(0o600);
      }
    }),
  );

  it.effect('removes a value or a secret saved as null and keeps the others', () =>
    Effect.gen(function* () {
      const path = folder();
      const settings = yield* store(path);
      yield* settings.save({
        values: { port: '4500', speechModel: 'whisper' },
        secrets: { giteaToken: Redacted.make('a'), brainstormApiKey: Redacted.make('b') },
      });
      const saved = yield* settings.save({
        values: { speechModel: null },
        secrets: { giteaToken: null },
      });
      expect(saved.values).toEqual({ port: '4500' });
      expect(Object.keys(saved.secrets)).toEqual(['brainstormApiKey']);
    }),
  );

  it.effect('marks the secrets unreadable when the settings key is lost', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* (yield* store(path)).save({ secrets: { giteaToken: Redacted.make('a') } });
      rmSync(join(path, 'settings.key'));

      const settings = yield* store(path);
      expect(yield* settings.current).toMatchObject({ secrets: {}, unreadable: ['giteaToken'] });
      const saved = yield* settings.save({ secrets: { giteaToken: Redacted.make('b') } });
      expect(saved.unreadable).toEqual([]);
      expect(secretOf(saved.secrets.giteaToken)).toBe('b');
    }),
  );

  it.effect('reports a damaged settings file and leaves it alone until a save', () =>
    Effect.gen(function* () {
      const path = folder();
      mkdirSync(path, { recursive: true });
      writeFileSync(join(path, 'settings.json'), '{ not json');

      const settings = yield* store(path, { environment: { COMMS_PORT: '4999' } });
      const current = yield* settings.current;
      expect(current.values).toEqual({});
      expect(current.problem).toBe('settings.json is not readable.');
      expect(readFileSync(join(path, 'settings.json'), 'utf-8')).toBe('{ not json');

      const saved = yield* settings.save({ values: { port: '4600' } });
      expect(saved).toMatchObject({ values: { port: '4600' }, problem: undefined });
    }),
  );

  it.effect('leaves a damaged secrets file alone when a save changes only plain values', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* (yield* store(path)).save({ secrets: { giteaToken: Redacted.make('a') } });
      writeFileSync(join(path, 'secrets.json'), '{ damaged');

      const settings = yield* store(path);
      expect((yield* settings.current).problem).toBe('secrets.json is not readable.');
      yield* settings.save({ values: { port: '4600' } });
      expect(readFileSync(join(path, 'secrets.json'), 'utf-8')).toBe('{ damaged');
    }),
  );

  it.effect('keeps the key file private even when it was made wider', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* store(path);
      chmodSync(join(path, 'settings.key'), 0o644);
      yield* store(path);
      expect(statSync(join(path, 'settings.key')).mode & 0o777).toBe(0o600);
    }),
  );

  it.effect('drops a stored value that does not validate', () =>
    Effect.gen(function* () {
      const path = folder();
      mkdirSync(path, { recursive: true });
      writeFileSync(
        join(path, 'settings.json'),
        JSON.stringify({ version: 1, values: { port: 'abc', multiplexer: 'hc', unknown: 'x' } }),
      );
      expect((yield* (yield* store(path)).current).values).toEqual({ multiplexer: 'hc' });
    }),
  );

  it.effect('shows each saved settings in its changes', () =>
    Effect.gen(function* () {
      const settings = yield* store(folder());
      const fiber = yield* settings.changes.pipe(
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Effect.yieldNow;
      yield* settings.save({ values: { port: '4700' } });
      const seen = yield* Fiber.join(fiber);
      expect(Array.from(seen).map((settings) => settings.values.port)).toEqual([undefined, '4700']);
    }),
  );
});

describe('the one-time import', () => {
  it.effect('copies the environment, else the configuration file, and encrypts the secrets', () =>
    Effect.gen(function* () {
      const path = folder();
      const opened = yield* openInstanceSettings({
        folder: path,
        importFrom: {
          environment: {
            COMMS_PORT: '4410',
            COMMS_GITEA_TOKEN: 'gitea-env-token',
            COMMS_SPEECH_URL: '',
            HOME: '/home/me',
          },
          configFile: { COMMS_PORT: '9999', COMMS_MULTIPLEXER: 'hc', COMMS_SPEECH_URL: 'bad' },
        },
      });
      expect(opened.fresh).toBe(true);
      expect(opened.imported).toEqual(['COMMS_PORT', 'COMMS_MULTIPLEXER', 'COMMS_GITEA_TOKEN']);
      expect(opened.skipped).toEqual(['COMMS_SPEECH_URL']);
      const current = yield* opened.settings.current;
      expect(current.values).toEqual({ port: '4410', multiplexer: 'hc' });
      expect(secretOf(current.secrets.giteaToken)).toBe('gitea-env-token');
      for (const text of filesOf(path)) expect(text).not.toContain('gitea-env-token');
    }),
  );

  it.effect('keeps the stored secrets when the settings file alone is missing', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* (yield* store(path)).save({ secrets: { giteaToken: Redacted.make('kept') } });
      rmSync(join(path, 'settings.json'));

      const opened = yield* openInstanceSettings({
        folder: path,
        importFrom: { environment: { COMMS_GITEA_TOKEN: 'env', COMMS_MISSION_GITEA_TOKEN: 'bot' } },
      });
      const current = yield* opened.settings.current;
      expect(secretOf(current.secrets.giteaToken)).toBe('kept');
      expect(secretOf(current.secrets.missionBotToken)).toBe('bot');
    }),
  );

  it.effect('runs only once: a removed setting stays removed, and the old names are listed', () =>
    Effect.gen(function* () {
      const path = folder();
      const environment = { COMMS_SPEECH_MODEL: 'whisper', COMMS_GITEA_TOKEN: 't' };
      const first = yield* openInstanceSettings({ folder: path, importFrom: { environment } });
      yield* first.settings.save({ values: { speechModel: null } });

      const again = yield* openInstanceSettings({ folder: path, importFrom: { environment } });
      expect(again.fresh).toBe(false);
      expect(again.imported).toEqual([]);
      expect(again.stillSet).toEqual(['COMMS_GITEA_TOKEN', 'COMMS_SPEECH_MODEL']);
      expect((yield* again.settings.current).values).toEqual({});
    }),
  );

  it.effect('logs the names of the import, never a value', () =>
    Effect.gen(function* () {
      const records: Array<unknown> = [];
      const layer = Logger.layer([Logger.make(({ message }) => records.push(message))], {
        mergeWithExisting: false,
      });
      const environment = { COMMS_GITEA_TOKEN: 'gitea-log-secret', COMMS_PORT: 'bad-port' };
      yield* InstanceSettingsOutbound.pipe(
        Effect.provide(
          Layer.provide(layerFile({ folder: folder(), importFrom: { environment } }), layer),
        ),
      );
      const text = JSON.stringify(records);
      expect(text).toContain('COMMS_GITEA_TOKEN');
      expect(text).toContain('COMMS_PORT');
      expect(text).not.toContain('gitea-log-secret');
      expect(text).not.toContain('bad-port');
    }),
  );
});
