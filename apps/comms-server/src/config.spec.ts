import { describe, expect, it } from '@effect/vitest';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootstrapConfig, HOST, releaseVersion, speechSettings } from './config.js';

const withEnv =
  (env: Record<string, string>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provide(effect, ConfigProvider.layer(ConfigProvider.fromEnv({ env })));

describe('bootstrapConfig', () => {
  it.effect('needs no setting: the folders have defaults below the home folder', () =>
    Effect.gen(function* () {
      expect(yield* bootstrapConfig).toEqual({
        settingsDir: `${homedir()}/.config/pocket-comms`,
        stateDir: `${homedir()}/.pocket-comms`,
        webDist: Option.none(),
        deployScript: Option.none(),
        memoryCore: Option.none(),
        service: false,
      });
    }).pipe(withEnv({})),
  );

  it.effect('reads the folders, the install and the service from the environment', () =>
    Effect.gen(function* () {
      expect(yield* bootstrapConfig).toEqual({
        settingsDir: '/etc/comms',
        stateDir: '/var/comms',
        webDist: Option.some('/release/web'),
        deployScript: Option.some('/cloud/deploy.sh'),
        memoryCore: Option.some('http://localhost:3000/me/memory-core.git'),
        service: true,
      });
    }).pipe(
      withEnv({
        COMMS_SETTINGS_DIR: '/etc/comms',
        COMMS_STATE_DIR: '/var/comms',
        COMMS_WEB_DIST: '/release/web',
        COMMS_DEPLOY_SCRIPT: '/cloud/deploy.sh',
        COMMS_MEMORY_CORE: 'http://localhost:3000/me/memory-core.git',
        COMMS_SERVICE: '1',
        COMMS_PORT: '9999',
      }),
    ),
  );

  it.effect('treats empty values as none', () =>
    Effect.gen(function* () {
      const config = yield* bootstrapConfig;
      expect(Option.isNone(config.deployScript)).toBe(true);
      expect(Option.isNone(config.memoryCore)).toBe(true);
    }).pipe(withEnv({ COMMS_DEPLOY_SCRIPT: ' ', COMMS_MEMORY_CORE: '' })),
  );

  it('listens on the loopback interface only', () => {
    expect(HOST).toBe('127.0.0.1');
  });
});

describe('speechSettings', () => {
  const URL = Option.some('http://localhost:4430/v1');
  const MODEL = Option.some('Systran/faster-whisper-small');

  it('sets voice messages up with both settings', () => {
    expect(speechSettings(URL, MODEL)).toEqual({
      _tag: 'On',
      url: 'http://localhost:4430/v1',
      model: 'Systran/faster-whisper-small',
    });
  });

  it('leaves them off without either setting', () => {
    expect(speechSettings(Option.none(), Option.none())).toEqual({ _tag: 'Off' });
  });

  it('leaves them off with only one setting, and says so', () => {
    expect(speechSettings(URL, Option.none())).toEqual({ _tag: 'HalfSet' });
    expect(speechSettings(Option.none(), MODEL)).toEqual({ _tag: 'HalfSet' });
  });

  it('leaves them off with a URL that is not http, and says so', () => {
    expect(speechSettings(Option.some('localhost:4430/v1'), MODEL)).toEqual({ _tag: 'BadUrl' });
    expect(speechSettings(Option.some('not a url'), MODEL)).toEqual({ _tag: 'BadUrl' });
    expect(speechSettings(Option.some('ftp://localhost/v1'), MODEL)).toEqual({ _tag: 'BadUrl' });
  });
});

describe('releaseVersion', () => {
  it("reads the release's VERSION file", () => {
    const file = join(mkdtempSync(join(tmpdir(), 'release-')), 'VERSION');
    writeFileSync(file, '0.40.0\n');

    expect(releaseVersion(file)).toBe('0.40.0');
  });

  it('is dev outside a release', () => {
    const empty = join(mkdtempSync(join(tmpdir(), 'release-')), 'VERSION');
    writeFileSync(empty, '\n');

    expect(releaseVersion(join(tmpdir(), 'no-such-release', 'VERSION'))).toBe('dev');
    expect(releaseVersion(empty)).toBe('dev');
  });
});
