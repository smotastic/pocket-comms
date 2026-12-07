import { ServerLifecycleOutbound } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';

// The running server's restart: it ends the process after the answer is sent, and its service
// manager (launchd's KeepAlive, systemd's Restart=always) starts it again.

export interface ServerLifecycleOptions {
  /** The port the server listens on. */
  readonly port: number;
  /** A service manager runs the server; without one a restart is refused. */
  readonly canRestart: boolean;
  /** How long the answer has to reach the app before the process ends. Default 500 ms. */
  readonly delayMs?: number;
  /** Ends the process; `process.exit` by default. */
  readonly exit?: () => void;
}

export const layer = ({
  port,
  canRestart,
  delayMs = 500,
  exit = () => process.exit(0),
}: ServerLifecycleOptions) =>
  Layer.succeed(
    ServerLifecycleOutbound,
    ServerLifecycleOutbound.of({
      port,
      canRestart,
      restart: Effect.gen(function* () {
        yield* Effect.logInfo('The server restarts for a changed setting.');
        yield* Effect.sync(() => void setTimeout(exit, delayMs).unref());
      }),
    }),
  );
