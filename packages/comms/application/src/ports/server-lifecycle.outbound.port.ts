import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';

/** The running server: whether a service manager starts it again, and its restart. */
export class ServerLifecycleOutbound extends Context.Service<
  ServerLifecycleOutbound,
  {
    readonly canRestart: boolean;
    /** Ends the server soon, after the current answer; its service manager starts it again. */
    readonly restart: Effect.Effect<void>;
  }
>()('comms/application/ServerLifecycleOutbound') {}
