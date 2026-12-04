import { describe, expect, it } from '@effect/vitest';
import * as Config from 'effect/Config';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_CONFIG_FILE,
  configFilePath,
  configProvider,
  parseConfigFile,
  readConfigFile,
} from './config-file.js';

describe('parseConfigFile', () => {
  it('reads KEY=value lines and skips blank lines and comments', () => {
    expect(
      parseConfigFile(
        [
          '# The allowed login',
          '',
          'COMMS_ALLOWED_LOGIN=someone@github',
          '  COMMS_PORT = 4500  ',
        ].join('\n'),
      ),
    ).toEqual({
      _tag: 'Read',
      values: { COMMS_ALLOWED_LOGIN: 'someone@github', COMMS_PORT: '4500' },
    });
  });

  it('removes one pair of quotes and keeps = and # inside a value', () => {
    expect(
      parseConfigFile(
        [
          `COMMS_AGENT_ARGS="--model opus"`,
          `COMMS_DATABASE_URL='postgres://comms:a=b#c@127.0.0.1/comms'`,
          'COMMS_SEED_EXCLUDE=a=b#c',
          'COMMS_FLIGHT_ARCHIVE=',
        ].join('\r\n'),
      ),
    ).toEqual({
      _tag: 'Read',
      values: {
        COMMS_AGENT_ARGS: '--model opus',
        COMMS_DATABASE_URL: 'postgres://comms:a=b#c@127.0.0.1/comms',
        COMMS_SEED_EXCLUDE: 'a=b#c',
        COMMS_FLIGHT_ARCHIVE: '',
      },
    });
  });

  it('names the first line that is not KEY=value', () => {
    expect(parseConfigFile(['COMMS_PORT=4500', '# fine', 'not a setting'].join('\n'))).toEqual({
      _tag: 'BadLine',
      line: 3,
    });
    expect(parseConfigFile('1PORT=4500')).toEqual({ _tag: 'BadLine', line: 1 });
  });
});

describe('configFilePath', () => {
  it('is ~/.config/pocket-comms/comms.env unless COMMS_CONFIG names another file', () => {
    expect(configFilePath({}, '/home/owner')).toEqual({
      path: join('/home/owner', DEFAULT_CONFIG_FILE),
      named: false,
    });
    expect(configFilePath({ COMMS_CONFIG: ' ' }, '/home/owner').named).toBe(false);
    expect(configFilePath({ COMMS_CONFIG: '/srv/comms.env' }, '/home/owner')).toEqual({
      path: '/srv/comms.env',
      named: true,
    });
  });
});

describe('readConfigFile', () => {
  const folder = () => mkdtempSync(join(tmpdir(), 'comms-config-'));

  it.effect('reads the default file when it is there', () =>
    Effect.gen(function* () {
      const home = folder();
      const path = join(home, DEFAULT_CONFIG_FILE);
      mkdirSync(join(home, '.config', 'pocket-comms'), { recursive: true });
      writeFileSync(path, 'COMMS_PORT=4500\n');

      expect(yield* readConfigFile({}, home)).toEqual({ path, values: { COMMS_PORT: '4500' } });
    }),
  );

  it.effect('reads no file when the default one is missing', () =>
    Effect.gen(function* () {
      expect(yield* readConfigFile({}, folder())).toEqual({ path: undefined, values: {} });
    }),
  );

  it.effect('fails when the file COMMS_CONFIG names is missing, naming it', () =>
    Effect.gen(function* () {
      const path = join(folder(), 'missing.env');
      const exit = yield* Effect.exit(readConfigFile({ COMMS_CONFIG: path }, folder()));

      expect(Exit.isFailure(exit)).toBe(true);
      expect(JSON.stringify(exit)).toContain(`The configuration file ${path} does not exist.`);
    }),
  );

  it.effect('fails on a bad line, naming the file and the line', () =>
    Effect.gen(function* () {
      const path = join(folder(), 'comms.env');
      writeFileSync(path, 'COMMS_PORT=4500\n\nnot a setting\n');
      const exit = yield* Effect.exit(readConfigFile({ COMMS_CONFIG: path }, folder()));

      expect(JSON.stringify(exit)).toContain(
        `Line 3 of the configuration file ${path} is not KEY=value.`,
      );
    }),
  );
});

describe('configProvider', () => {
  const port = Config.Port('COMMS_PORT').pipe(Config.withDefault(4410));
  const read = (file: Record<string, string>, env: Record<string, string>) =>
    port.pipe(Effect.provide(ConfigProvider.layer(configProvider(file, env))));

  it.effect('takes a setting from the file when the environment has none', () =>
    Effect.gen(function* () {
      expect(yield* read({ COMMS_PORT: '4500' }, {})).toBe(4500);
    }),
  );

  it.effect('lets the environment win over the file', () =>
    Effect.gen(function* () {
      expect(yield* read({ COMMS_PORT: '4500' }, { COMMS_PORT: '4600' })).toBe(4600);
    }),
  );

  it.effect('keeps the default when neither names the setting', () =>
    Effect.gen(function* () {
      expect(yield* read({}, {})).toBe(4410);
    }),
  );
});
