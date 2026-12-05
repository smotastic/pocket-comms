import { NodeHttpServer, NodeRuntime } from '@effect/platform-node';
import { Observability } from '@pocket-comms/backend-shared/observability';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { server } from './composition.js';
import { configProvider, readConfigFile } from './config-file.js';
import { HOST, serverConfig, speechSettings } from './config.js';

const serve = (configFile: string | undefined) =>
  Effect.gen(function* () {
    const config = yield* serverConfig;
    const speech = speechSettings(config.speechUrl, config.speechModel);
    if (speech._tag === 'HalfSet') {
      yield* Effect.logWarning(
        'Voice messages stay off: set COMMS_SPEECH_URL and COMMS_SPEECH_MODEL together.',
      );
    }
    if (speech._tag === 'BadUrl') {
      yield* Effect.logWarning(
        'Voice messages stay off: COMMS_SPEECH_URL is not an http URL, such as http://localhost:4430/v1.',
      );
    }
    yield* Effect.logInfo('pocket-comms listens').pipe(
      Effect.annotateLogs({
        url: `http://${HOST}:${config.port}`,
        multiplexer: config.multiplexer,
        socket: config.multiplexer === 'hc' ? config.hcSocketPath : config.socketPath,
        gitea: Option.getOrElse(config.giteaUrl, () => 'none'),
        giteaToken: Option.isSome(config.giteaToken) ? 'set' : 'not set',
        missionToken: Option.isSome(config.missionToken) ? 'set' : 'not set',
        deployScript: Option.getOrElse(config.deployScript, () => 'not set'),
        flightArchive: Option.getOrElse(config.flightArchive, () => 'not set'),
        memoryCore: Option.getOrElse(config.memoryCore, () => 'not set'),
        logbook: Option.isSome(config.databaseUrl) ? 'set' : 'not set up',
        brainstorm: Option.getOrElse(config.brainstormModel, () => 'not set up'),
        speech: speech._tag === 'On' ? speech.model : 'not set up',
        state: config.stateDir,
        config: configFile ?? 'none',
      }),
    );
    return Observability.serve(
      server({
        allowedLogin: config.allowedLogin,
        multiplexer: config.multiplexer,
        socketPath: config.socketPath,
        hcSocketPath: config.hcSocketPath,
        home: homedir(),
        repositoriesRoot: config.repositoriesRoot,
        worktreesRoot: config.worktreesRoot,
        agentArgs: config.agentArgs,
        gitea: { url: config.giteaUrl, token: config.giteaToken, hosts: config.giteaHosts },
        missionToken: config.missionToken,
        deployScript: config.deployScript,
        seedExclude: config.seedExclude,
        flightArchive: config.flightArchive,
        memoryCore: config.memoryCore,
        database: config.databaseUrl,
        // The settings ship beside the build, in the release's `mission` folder (ADR 0019).
        missionSettings: fileURLToPath(new URL('../mission/claude-settings.json', import.meta.url)),
        // The status line that reports Claude's usage limits runs on this Node (spec 038).
        missionStatusLine: [
          process.execPath,
          fileURLToPath(new URL('./mission-statusline.js', import.meta.url)),
        ],
        stateDir: config.stateDir,
        ...(speech._tag === 'On' ? { speech: { url: speech.url, model: speech.model } } : {}),
        ...Option.match(config.webDist, { onNone: () => ({}), onSome: (webDist) => ({ webDist }) }),
      }),
      { serviceName: 'comms-server' },
    ).pipe(Layer.provide(NodeHttpServer.layer(createServer, { port: config.port, host: HOST })));
  });

// Serves the API and, when `COMMS_WEB_DIST` names the built web app, the app itself, on
// 127.0.0.1 only. `tailscale serve` makes it reachable on the tailnet (see the README).
// The settings come from the environment, then from the configuration file (ADR 0025).
const main = Layer.unwrap(
  Effect.gen(function* () {
    const file = yield* readConfigFile(process.env, homedir());
    return Layer.unwrap(serve(file.path)).pipe(
      Layer.provide(ConfigProvider.layer(configProvider(file.values, process.env))),
    );
  }),
);

Layer.launch(main).pipe(NodeRuntime.runMain);
