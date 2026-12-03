import { FlightArchiveInbound } from '@pocket-comms/comms-application';
import { CommsApi } from '@pocket-comms/comms-contract';
import * as Effect from 'effect/Effect';
import { HttpApiBuilder } from 'effect/http-api';

/** Implements the `flightArchive` group; the wire shape equals the application DTO. */
export const flightArchiveHandlers = HttpApiBuilder.group(
  CommsApi,
  'flightArchive',
  Effect.fn(function* (handlers) {
    const flightArchiveInbound = yield* FlightArchiveInbound;

    return handlers.handle('read', () => flightArchiveInbound.read);
  }),
);
