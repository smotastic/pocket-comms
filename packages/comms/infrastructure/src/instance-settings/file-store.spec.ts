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
import { loadOrCreateKey, sealSecret } from './secret-box.js';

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
      expect(current).toEqual({
        values: {},
        secrets: {},
        unreadable: [],
        botTokens: {},
        unreadableBotTokens: [],
        buddyTokens: {},
        unreadableBuddyTokens: [],
        toolTokens: {},
        unreadableToolTokens: [],
        problem: undefined,
      });
      expect(statSync(path).mode & 0o777).toBe(0o700);
      expect(existsSync(join(path, 'settings.json'))).toBe(true);
    }),
  );

  it.effect('keeps values and secrets across a new store, with no secret as plain text', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* (yield* store(path)).save({
        values: { port: '4500', speechUrl: 'http://localhost:3000' },
        secrets: { brainstormApiKey: Redacted.make('brainstorm-secret-key') },
      });

      const current = yield* (yield* store(path)).current;
      expect(current.values).toEqual({ port: '4500', speechUrl: 'http://localhost:3000' });
      expect(secretOf(current.secrets.brainstormApiKey)).toBe('brainstorm-secret-key');
      for (const text of filesOf(path)) expect(text).not.toContain('brainstorm-secret-key');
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
        secrets: {
          databaseUrl: Redacted.make('postgres://a@h/db'),
          brainstormApiKey: Redacted.make('b'),
        },
      });
      const saved = yield* settings.save({
        values: { speechModel: null },
        secrets: { databaseUrl: null },
      });
      expect(saved.values).toEqual({ port: '4500' });
      expect(Object.keys(saved.secrets)).toEqual(['brainstormApiKey']);
    }),
  );

  it.effect('marks the secrets unreadable when the settings key is lost', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* (yield* store(path)).save({ secrets: { brainstormApiKey: Redacted.make('a') } });
      rmSync(join(path, 'settings.key'));

      const settings = yield* store(path);
      expect(yield* settings.current).toMatchObject({
        secrets: {},
        unreadable: ['brainstormApiKey'],
      });
      const saved = yield* settings.save({ secrets: { brainstormApiKey: Redacted.make('b') } });
      expect(saved.unreadable).toEqual([]);
      expect(secretOf(saved.secrets.brainstormApiKey)).toBe('b');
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
      yield* (yield* store(path)).save({ secrets: { brainstormApiKey: Redacted.make('a') } });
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
            COMMS_BRAINSTORM_API_KEY: 'brainstorm-env-key',
            COMMS_SPEECH_URL: '',
            HOME: '/home/me',
          },
          configFile: { COMMS_PORT: '9999', COMMS_MULTIPLEXER: 'hc', COMMS_SPEECH_URL: 'bad' },
        },
      });
      expect(opened.fresh).toBe(true);
      expect(opened.imported).toEqual([
        'COMMS_PORT',
        'COMMS_MULTIPLEXER',
        'COMMS_BRAINSTORM_API_KEY',
      ]);
      expect(opened.skipped).toEqual(['COMMS_SPEECH_URL']);
      const current = yield* opened.settings.current;
      expect(current.values).toEqual({ port: '4410', multiplexer: 'hc' });
      expect(secretOf(current.secrets.brainstormApiKey)).toBe('brainstorm-env-key');
      for (const text of filesOf(path)) expect(text).not.toContain('brainstorm-env-key');
    }),
  );

  it.effect('keeps the stored secrets when the settings file alone is missing', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* (yield* store(path)).save({ secrets: { brainstormApiKey: Redacted.make('kept') } });
      rmSync(join(path, 'settings.json'));

      const opened = yield* openInstanceSettings({
        folder: path,
        importFrom: {
          environment: {
            COMMS_BRAINSTORM_API_KEY: 'env',
            COMMS_GITEA_URL: 'http://localhost:3000',
            COMMS_MISSION_GITEA_TOKEN: 'bot',
          },
        },
      });
      const current = yield* opened.settings.current;
      expect(secretOf(current.secrets.brainstormApiKey)).toBe('kept');
      expect(secretOf(current.botTokens['localhost'])).toBe('bot');
      expect(opened.imported).toContain('COMMS_MISSION_GITEA_TOKEN');
    }),
  );

  it.effect('runs only once: a removed setting stays removed, and the old names are listed', () =>
    Effect.gen(function* () {
      const path = folder();
      const environment = { COMMS_SPEECH_MODEL: 'whisper', COMMS_BRAINSTORM_API_KEY: 't' };
      const first = yield* openInstanceSettings({ folder: path, importFrom: { environment } });
      yield* first.settings.save({ values: { speechModel: null } });

      const again = yield* openInstanceSettings({ folder: path, importFrom: { environment } });
      expect(again.fresh).toBe(false);
      expect(again.imported).toEqual([]);
      expect(again.stillSet).toEqual(['COMMS_BRAINSTORM_API_KEY', 'COMMS_SPEECH_MODEL']);
    }),
  );

  it.effect('names the old Gitea settings as still set, and imports none of them', () =>
    Effect.gen(function* () {
      const environment = {
        COMMS_GITEA_URL: 'http://localhost:3000',
        COMMS_GITEA_TOKEN: 'old-gitea-token',
        COMMS_GITEA_HOSTS: 'gitea',
      };
      const path = folder();
      const opened = yield* openInstanceSettings({ folder: path, importFrom: { environment } });
      expect(opened.imported).toEqual([]);
      const again = yield* openInstanceSettings({ folder: path, importFrom: { environment } });
      expect(again.stillSet).toEqual(['COMMS_GITEA_HOSTS', 'COMMS_GITEA_TOKEN', 'COMMS_GITEA_URL']);
      expect(yield* opened.settings.current).toMatchObject({ values: {}, secrets: {} });
      for (const text of filesOf(path)) expect(text).not.toContain('old-gitea-token');
      expect((yield* again.settings.current).values).toEqual({});
    }),
  );

  it.effect('logs the names of the import, never a value', () =>
    Effect.gen(function* () {
      const records: Array<unknown> = [];
      const layer = Logger.layer([Logger.make(({ message }) => records.push(message))], {
        mergeWithExisting: false,
      });
      const environment = {
        COMMS_BRAINSTORM_API_KEY: 'brainstorm-log-secret',
        COMMS_PORT: 'bad-port',
      };
      yield* InstanceSettingsOutbound.pipe(
        Effect.provide(
          Layer.provide(layerFile({ folder: folder(), importFrom: { environment } }), layer),
        ),
      );
      const text = JSON.stringify(records);
      expect(text).toContain('COMMS_BRAINSTORM_API_KEY');
      expect(text).toContain('COMMS_PORT');
      expect(text).not.toContain('brainstorm-log-secret');
      expect(text).not.toContain('bad-port');
    }),
  );
});

/** A settings folder as a release before spec 067 left it: one mission bot token. */
const oldFolder = async (values: Readonly<Record<string, string>>, sealedExtra = {}) => {
  const path = folder();
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const { key } = await loadOrCreateKey(join(path, 'settings.key'));
  writeFileSync(join(path, 'settings.json'), JSON.stringify({ version: 1, values }));
  const secrets = {
    missionBotToken: sealSecret(key, 'missionBotToken', 'old-bot-token'),
    ...Object.fromEntries(
      Object.entries(sealedExtra).map(([name, value]) => [
        name,
        sealSecret(key, name, String(value)),
      ]),
    ),
  };
  writeFileSync(join(path, 'secrets.json'), JSON.stringify({ version: 1, secrets }));
  return path;
};

describe('the buddy tokens (spec 070)', () => {
  it.effect('keeps a token per name, sealed, and revokes one saved as null', () =>
    Effect.gen(function* () {
      const path = folder();
      const settings = yield* store(path);
      yield* settings.save({
        buddyTokens: { 'm5-stopwatch': Redacted.make('buddy-secret'), old: Redacted.make('b') },
      });
      const saved = yield* settings.save({ buddyTokens: { old: null } });
      expect(Object.keys(saved.buddyTokens)).toEqual(['m5-stopwatch']);
      expect(saved.botTokens).toEqual({});

      const again = yield* (yield* store(path)).current;
      expect(secretOf(again.buddyTokens['m5-stopwatch'])).toBe('buddy-secret');
      for (const text of filesOf(path)) expect(text).not.toContain('buddy-secret');
    }),
  );

  it.effect('marks a token unreadable when the settings key is lost', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* (yield* store(path)).save({ buddyTokens: { m5: Redacted.make('a') } });
      rmSync(join(path, 'settings.key'));
      expect(yield* (yield* store(path)).current).toMatchObject({
        buddyTokens: {},
        unreadableBuddyTokens: ['m5'],
      });
    }),
  );

  it.effect('ignores a change with a bad name', () =>
    Effect.gen(function* () {
      const path = folder();
      const saved = yield* (yield* store(path)).save({
        buddyTokens: { 'Bad Name': Redacted.make('a') },
      });
      expect(saved.buddyTokens).toEqual({});
    }),
  );
});

describe('the tool tokens', () => {
  it.effect('keeps a token per name, sealed, and revokes one saved as null', () =>
    Effect.gen(function* () {
      const path = folder();
      const settings = yield* store(path);
      yield* settings.save({
        toolTokens: { 'pocket-bridge': Redacted.make('tool-secret'), old: Redacted.make('b') },
      });
      const saved = yield* settings.save({ toolTokens: { old: null } });
      expect(Object.keys(saved.toolTokens)).toEqual(['pocket-bridge']);
      expect(saved.buddyTokens).toEqual({});
      expect(saved.botTokens).toEqual({});

      const again = yield* (yield* store(path)).current;
      expect(secretOf(again.toolTokens['pocket-bridge'])).toBe('tool-secret');
      for (const text of filesOf(path)) expect(text).not.toContain('tool-secret');
      expect(readFileSync(join(path, 'secrets.json'), 'utf-8')).toContain(
        'toolToken@pocket-bridge',
      );
    }),
  );

  it.effect('marks a token unreadable when the settings key is lost', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* (yield* store(path)).save({ toolTokens: { bridge: Redacted.make('a') } });
      rmSync(join(path, 'settings.key'));
      expect(yield* (yield* store(path)).current).toMatchObject({
        toolTokens: {},
        unreadableToolTokens: ['bridge'],
      });
    }),
  );

  it.effect('ignores a change with a bad name', () =>
    Effect.gen(function* () {
      const path = folder();
      const saved = yield* (yield* store(path)).save({
        toolTokens: { 'Bad Name': Redacted.make('a') },
      });
      expect(saved.toolTokens).toEqual({});
    }),
  );
});

describe('the mission bot tokens per forge host (spec 067)', () => {
  it.effect('keeps a token per host, sealed, and removes one saved as null', () =>
    Effect.gen(function* () {
      const path = folder();
      const settings = yield* store(path);
      yield* settings.save({
        botTokens: { 'github.com': Redacted.make('gh-bot-token'), localhost: Redacted.make('b') },
      });
      const saved = yield* settings.save({ botTokens: { localhost: null } });
      expect(Object.keys(saved.botTokens)).toEqual(['github.com']);

      const again = yield* (yield* store(path)).current;
      expect(secretOf(again.botTokens['github.com'])).toBe('gh-bot-token');
      for (const text of filesOf(path)) expect(text).not.toContain('gh-bot-token');
    }),
  );

  it.effect('marks a token unreadable when the settings key is lost', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* (yield* store(path)).save({ botTokens: { 'github.com': Redacted.make('a') } });
      rmSync(join(path, 'settings.key'));
      expect(yield* (yield* store(path)).current).toMatchObject({
        botTokens: {},
        unreadableBotTokens: ['github.com'],
      });
    }),
  );

  it.effect("moves the old mission bot token to the Gitea URL's host, once", () =>
    Effect.gen(function* () {
      const path = yield* Effect.promise(() => oldFolder({ giteaUrl: 'http://localhost:3000' }));
      const opened = yield* openInstanceSettings({ folder: path });
      expect(opened.movedBotToken).toBe('localhost');
      const current = yield* opened.settings.current;
      expect(secretOf(current.botTokens['localhost'])).toBe('old-bot-token');
      const file = JSON.parse(readFileSync(join(path, 'secrets.json'), 'utf-8'));
      expect(Object.keys(file.secrets)).toEqual(['missionBotToken@localhost']);

      const again = yield* openInstanceSettings({ folder: path });
      expect(again.movedBotToken).toBeUndefined();
      expect(secretOf((yield* again.settings.current).botTokens['localhost'])).toBe(
        'old-bot-token',
      );
    }),
  );

  it.effect("keeps a host's own token over the old one, and drops the old one", () =>
    Effect.gen(function* () {
      const path = yield* Effect.promise(() =>
        oldFolder({ giteaUrl: 'http://localhost:3000' }, { 'missionBotToken@localhost': 'newer' }),
      );
      const current = yield* (yield* openInstanceSettings({ folder: path })).settings.current;
      expect(secretOf(current.botTokens['localhost'])).toBe('newer');
      const file = JSON.parse(readFileSync(join(path, 'secrets.json'), 'utf-8'));
      expect(Object.keys(file.secrets)).toEqual(['missionBotToken@localhost']);
    }),
  );

  it.effect(
    'drops the Gitea settings of a release before spec 067, after the bot token moved',
    () =>
      Effect.gen(function* () {
        const path = yield* Effect.promise(() =>
          oldFolder(
            { giteaUrl: 'http://localhost:3000', giteaHosts: 'gitea', port: '4500' },
            { giteaToken: 'old-gitea-token' },
          ),
        );
        const opened = yield* openInstanceSettings({ folder: path });
        expect(opened.movedBotToken).toBe('localhost');
        expect((yield* opened.settings.current).values).toEqual({ port: '4500' });
        const settings = JSON.parse(readFileSync(join(path, 'settings.json'), 'utf-8'));
        expect(settings.values).toEqual({ port: '4500' });
        const secrets = JSON.parse(readFileSync(join(path, 'secrets.json'), 'utf-8'));
        expect(Object.keys(secrets.secrets)).toEqual(['missionBotToken@localhost']);
      }),
  );

  it.effect('leaves the old token alone without a Gitea URL to name its host', () =>
    Effect.gen(function* () {
      const path = yield* Effect.promise(() => oldFolder({}));
      const opened = yield* openInstanceSettings({ folder: path });
      expect(opened.movedBotToken).toBeUndefined();
      expect(opened.oldBotTokenLeft).toBe(true);
      expect((yield* opened.settings.current).botTokens).toEqual({});
      const file = JSON.parse(readFileSync(join(path, 'secrets.json'), 'utf-8'));
      expect(Object.keys(file.secrets)).toEqual(['missionBotToken']);
    }),
  );

  it.effect('lists the old environment name as one that can be removed', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* openInstanceSettings({ folder: path });
      const again = yield* openInstanceSettings({
        folder: path,
        importFrom: { environment: { COMMS_MISSION_GITEA_TOKEN: 'bot' } },
      });
      expect(again.stillSet).toEqual(['COMMS_MISSION_GITEA_TOKEN']);
    }),
  );
});
