import * as Context from 'effect/Context';
import type * as Option from 'effect/Option';

// The outbound port of the flight archive (spec 042, ADR 0023): where the instance keeps every
// planet's flight artifacts, from its settings.

export class FlightArchiveOutbound extends Context.Service<
  FlightArchiveOutbound,
  {
    /** The flight archive's git URL; none when the instance names none. */
    readonly url: Option.Option<string>;
  }
>()('comms/application/FlightArchiveOutbound') {}
