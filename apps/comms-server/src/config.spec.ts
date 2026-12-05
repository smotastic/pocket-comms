import { describe, expect, it } from '@effect/vitest';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import { homedir } from 'node:os';
import { HOST, serverConfig, speechSettings } from './config.js';

const withOnly =
  (env: Record<string, string>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provide(effect, ConfigProvider.layer(ConfigProvider.fromEnv({ env })));

/** The environment with the one required setting, unless `env` names it. */
const withEnv = (env: Record<string, string>) =>
  withOnly({ COMMS_ALLOWED_LOGIN: 'someone@', ...env });

describe('serverConfig', () => {
  it.effect('listens on port 4410 by default', () =>
    Effect.gen(function* () {
      const { giteaToken, missionToken, databaseUrl, ...config } = yield* serverConfig;

      expect(Option.isNone(giteaToken)).toBe(true);
      expect(Option.isNone(missionToken)).toBe(true);
      expect(Option.isNone(databaseUrl)).toBe(true);
      expect(config).toEqual({
        port: 4410,
        allowedLogin: 'someone@',
        multiplexer: 'herdr',
        socketPath: `${homedir()}/.config/herdr/herdr.sock`,
        hcSocketPath: `${homedir()}/.local/state/herdr-core/default/default.sock`,
        webDist: Option.none(),
        repositoriesRoot: `${homedir()}/Development/projects`,
        worktreesRoot: `${homedir()}/.herdr/worktrees`,
        agentArgs: [],
        giteaUrl: Option.none(),
        giteaHosts: ['gitea'],
        seedExclude: [],
        stateDir: `${homedir()}/.pocket-comms`,
        brainstormModel: Option.none(),
        deployScript: Option.none(),
        flightArchive: Option.none(),
        memoryCore: Option.none(),
        speechUrl: Option.none(),
        speechModel: Option.none(),
      });
    }).pipe(withEnv({})),
  );

  it.effect('needs COMMS_ALLOWED_LOGIN, and names it when it is missing (spec 044)', () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(serverConfig.pipe(withOnly({})));

      expect(Exit.isFailure(exit)).toBe(true);
      expect(String(Exit.isFailure(exit) ? Cause.pretty(exit.cause) : '')).toContain(
        'COMMS_ALLOWED_LOGIN',
      );
    }),
  );

  it.effect('reads its settings from the environment', () =>
    Effect.gen(function* () {
      const { giteaToken, missionToken, databaseUrl, ...config } = yield* serverConfig;

      expect(Option.map(giteaToken, Redacted.value)).toEqual(Option.some('secret-token'));
      expect(Option.map(missionToken, Redacted.value)).toEqual(Option.some('bot-token'));
      expect(Option.map(databaseUrl, Redacted.value)).toEqual(
        Option.some('postgres://comms:pw@127.0.0.1:5436/comms'),
      );
      expect(config).toEqual({
        port: 5000,
        allowedLogin: 'someone@github',
        multiplexer: 'hc',
        socketPath: '/tmp/herdr.sock',
        hcSocketPath: '/tmp/hc.sock',
        webDist: Option.some('/srv/web'),
        repositoriesRoot: '/srv/planets',
        worktreesRoot: '/srv/worktrees',
        agentArgs: ['--model', 'opus'],
        giteaUrl: Option.some('https://git.example.com'),
        giteaHosts: ['gitea', 'git.example.com'],
        seedExclude: ['pocket-cloud', 'pocket-mission'],
        stateDir: '/srv/state',
        brainstormModel: Option.some('gpt-6-luna'),
        deployScript: Option.some('/srv/pocket-cloud/scripts/deploy.sh'),
        flightArchive: Option.some('http://localhost:3000/smotastic/flight-archive.git'),
        memoryCore: Option.some('http://localhost:3000/smotastic/memory-core.git'),
        speechUrl: Option.some('http://localhost:4430/v1'),
        speechModel: Option.some('Systran/faster-whisper-small'),
      });
    }).pipe(
      withEnv({
        COMMS_PORT: '5000',
        COMMS_ALLOWED_LOGIN: 'someone@github',
        COMMS_MULTIPLEXER: 'hc',
        HERDR_SOCKET_PATH: '/tmp/herdr.sock',
        HC_SOCKET: '/tmp/hc.sock',
        COMMS_WEB_DIST: '/srv/web',
        COMMS_PROJECTS_ROOT: '/srv/planets',
        COMMS_WORKTREES_DIR: '/srv/worktrees',
        COMMS_AGENT_ARGS: ' --model   opus ',
        COMMS_GITEA_URL: 'https://git.example.com',
        COMMS_GITEA_TOKEN: 'secret-token',
        COMMS_MISSION_GITEA_TOKEN: 'bot-token',
        COMMS_DEPLOY_SCRIPT: '/srv/pocket-cloud/scripts/deploy.sh',
        COMMS_SEED_EXCLUDE: ' pocket-cloud, ,pocket-mission ',
        COMMS_FLIGHT_ARCHIVE: 'http://localhost:3000/smotastic/flight-archive.git',
        COMMS_MEMORY_CORE: 'http://localhost:3000/smotastic/memory-core.git',
        COMMS_DATABASE_URL: 'postgres://comms:pw@127.0.0.1:5436/comms',
        COMMS_GITEA_HOSTS: ' gitea, git.example.com ,',
        COMMS_STATE_DIR: '/srv/state',
        COMMS_BRAINSTORM_MODEL: 'gpt-6-luna',
        COMMS_SPEECH_URL: 'http://localhost:4430/v1',
        COMMS_SPEECH_MODEL: 'Systran/faster-whisper-small',
      }),
    ),
  );

  it.effect('has no forge without a Gitea URL, or with an empty one (spec 044)', () =>
    Effect.gen(function* () {
      const none = yield* serverConfig.pipe(withEnv({}));
      const empty = yield* serverConfig.pipe(withEnv({ COMMS_GITEA_URL: '  ' }));

      expect(Option.isNone(none.giteaUrl)).toBe(true);
      expect(Option.isNone(empty.giteaUrl)).toBe(true);
    }),
  );

  it.effect('treats an empty Gitea token as none and never shows it', () =>
    Effect.gen(function* () {
      const empty = yield* serverConfig.pipe(withEnv({ COMMS_GITEA_TOKEN: '' }));
      const set = yield* serverConfig.pipe(withEnv({ COMMS_GITEA_TOKEN: 'secret-token' }));

      expect(Option.isNone(empty.giteaToken)).toBe(true);
      expect(String(set.giteaToken)).not.toContain('secret-token');
      expect(JSON.stringify(set)).not.toContain('secret-token');
    }),
  );

  it.effect('treats an empty database URL as none and never shows it', () =>
    Effect.gen(function* () {
      const empty = yield* serverConfig.pipe(withEnv({ COMMS_DATABASE_URL: ' ' }));
      const set = yield* serverConfig.pipe(
        withEnv({ COMMS_DATABASE_URL: 'postgres://comms:pw@127.0.0.1:5436/comms' }),
      );

      expect(Option.isNone(empty.databaseUrl)).toBe(true);
      expect(JSON.stringify(set)).not.toContain('pw@');
    }),
  );

  it.effect('treats a flight archive of only spaces as none', () =>
    Effect.gen(function* () {
      const { flightArchive } = yield* serverConfig;

      expect(Option.isNone(flightArchive)).toBe(true);
    }).pipe(withEnv({ COMMS_FLIGHT_ARCHIVE: '   ' })),
  );

  it.effect.each(['rex', 'tmux', 'HC'])(
    'refuses the multiplexer %s and names the ones it knows',
    (multiplexer) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(serverConfig);

        expect(String(error)).toContain('COMMS_MULTIPLEXER');
        expect(String(error)).toContain('"herdr"');
        expect(String(error)).toContain('"hc"');
      }).pipe(withEnv({ COMMS_MULTIPLEXER: multiplexer })),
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
