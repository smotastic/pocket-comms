import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';

/** The running server: its port, whether a service manager starts it again, and its restart. */
export class ServerLifecycleOutbound extends Context.Service<
  ServerLifecycleOutbound,
  {
    /** The port the server listens on, as it started. */
    readonly port: number;
    readonly canRestart: boolean;
    /** Ends the server soon, after the current answer; its service manager starts it again. */
    readonly restart: Effect.Effect<void>;
  }
>()('comms/application/ServerLifecycleOutbound') {}
