import { NodeHttpServer, NodeRuntime } from '@effect/platform-node';
import { Observability } from '@pocket-comms/backend-shared/observability';
import { InstanceSettingsOutbound } from '@pocket-comms/comms-application';
import { InstanceSettings } from '@pocket-comms/comms-infrastructure';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { server } from './composition.js';
import { HOST, releaseVersion, speechSettings } from './config.js';
import { withHomeListener } from './home-listener.js';
import { openSettings } from './settings.js';

// Serves the API and, when `COMMS_WEB_DIST` names the built web app, the app itself, on
// 127.0.0.1 only; and, when its port is set, the home listener for pocket buddies (spec 070). The settings come from the settings folder (ADR 0028); the environment and the
// configuration file are read only once, by the one-time import.
const main = Layer.unwrap(
  Effect.gen(function* () {
    const { boot, opened } = yield* openSettings(process.env, homedir());
    const settings = InstanceSettings.typedSettings(yield* opened.settings.current, homedir());
    const speech = speechSettings(
      Option.fromNullishOr(settings.speechUrl),
      Option.fromNullishOr(settings.speechModel),
    );
    if (speech._tag === 'HalfSet') {
      yield* Effect.logWarning('Voice messages stay off: set the speech URL and model together.');
    }
    if (speech._tag === 'BadUrl') {
      yield* Effect.logWarning('Voice messages stay off: the speech URL is not an http URL.');
    }
    const kept = yield* opened.settings.current;
    yield* Effect.logInfo('pocket-comms listens').pipe(
      Effect.annotateLogs({
        url: `http://${HOST}:${settings.port}`,
        multiplexer: settings.multiplexer,
        socket: settings.multiplexer === 'hc' ? settings.hcSocket : settings.herdrSocket,
        tailscale: settings.allowedLogin ?? 'off',
        missionTokens: Object.keys(settings.missionBotTokens).join(', ') || 'none',
        deployScript: Option.getOrElse(boot.deployScript, () => 'not set'),
        flightArchive: settings.flightArchive ?? 'not set',
        logbook: settings.databaseUrl === undefined ? 'not set up' : 'set',
        brainstorm: settings.brainstormModel ?? 'not set up',
        homeListener:
          settings.homeListenerPort === undefined ? 'off' : `port ${settings.homeListenerPort}`,
        speech: speech._tag === 'On' ? speech.model : 'not set up',
        state: boot.stateDir,
        settings: boot.settingsDir,
        ...(kept.problem === undefined ? {} : { settingsProblem: kept.problem }),
        ...(kept.unreadable.length === 0 ? {} : { unreadableSecrets: kept.unreadable.join(', ') }),
      }),
    );
    const app = Observability.serve(
      server({
        settings,
        home: homedir(),
        settingsDir: boot.settingsDir,
        deployScript: boot.deployScript,
        memoryCore: boot.memoryCore,
        // The settings ship beside the build, in the release's `mission` folder (ADR 0019).
        missionSettings: fileURLToPath(new URL('../mission/claude-settings.json', import.meta.url)),
        // The status line that reports Claude's usage limits runs on this Node.
        missionStatusLine: [
          process.execPath,
          fileURLToPath(new URL('./mission-statusline.js', import.meta.url)),
        ],
        stateDir: boot.stateDir,
        canRestart: boot.service,
        // The release's `VERSION` file sits next to the build's folder.
        version: releaseVersion(fileURLToPath(new URL('../VERSION', import.meta.url))),
        ...(process.env['PI_CODING_AGENT_DIR'] === undefined
          ? {}
          : { piAgentDir: process.env['PI_CODING_AGENT_DIR'] }),
        ...Option.match(boot.webDist, {
          onNone: () => ({}),
          onSome: (webDist) => ({ webDist }),
        }),
      }),
      { serviceName: 'comms-server' },
    ).pipe(Layer.provide(NodeHttpServer.layer(createServer, { port: settings.port, host: HOST })));
    return withHomeListener(app, settings.homeListenerPort).pipe(
      Layer.provide(Layer.succeed(InstanceSettingsOutbound, opened.settings)),
    );
  }),
);

Layer.launch(main).pipe(NodeRuntime.runMain);
