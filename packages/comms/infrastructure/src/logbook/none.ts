import { LogbookOutbound } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Stream from 'effect/Stream';

/** The logbook without a database: not set up, it keeps nothing and every read is empty. */
export const layerNone = Layer.succeed(LogbookOutbound, {
  setUp: false,
  append: () => Effect.void,
  page: () => Effect.succeed([]),
  lastPreflight: () => Effect.succeed(undefined),
  agentEvents: () => Effect.succeed([]),
  appended: Stream.empty,
});
