import { FlightArchiveOutbound } from '@pocket-comms/comms-application';
import * as Layer from 'effect/Layer';
import type * as Option from 'effect/Option';

// The flight archive from the instance's setting `COMMS_FLIGHT_ARCHIVE` (spec 042, ADR 0023).

/** The flight archive the instance names by its git URL; none when it names none. */
export const layerSetting = (url: Option.Option<string>) =>
  Layer.succeed(FlightArchiveOutbound, FlightArchiveOutbound.of({ url }));
