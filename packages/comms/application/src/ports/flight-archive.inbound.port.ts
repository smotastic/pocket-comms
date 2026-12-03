import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { FlightArchiveDto } from '../dto/flight-archive.dto.js';
import { makeFlightArchive } from '../use-cases/flight-archive.use-case.js';

// The inbound port of the flight archive: where the instance keeps every planet's flight artifacts.

export class FlightArchiveInbound extends Context.Service<
  FlightArchiveInbound,
  {
    /** The flight archive's git URL, or null when the instance names none. */
    readonly read: Effect.Effect<FlightArchiveDto>;
  }
>()('comms/application/FlightArchiveInbound') {
  static readonly layer = Layer.effect(FlightArchiveInbound, makeFlightArchive);
}
