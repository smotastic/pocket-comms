import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import type { FlightArchiveDto } from '../dto/flight-archive.dto.js';
import { FlightArchiveOutbound } from '../ports/flight-archive.outbound.port.js';

// The flight archive is a setting of the instance (spec 042, ADR 0023): the server only says
// where it is; the agents clone it and push to it themselves.

export const makeFlightArchive = Effect.gen(function* () {
  const flightArchiveOutbound = yield* FlightArchiveOutbound;
  // Read at each request: the owner can change the flight archive while the server runs.
  return {
    read: Effect.sync(
      (): FlightArchiveDto => ({ url: Option.getOrNull(flightArchiveOutbound.url) }),
    ),
  };
});
