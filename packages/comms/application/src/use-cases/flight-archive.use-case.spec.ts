import { describe, expect, it } from '@effect/vitest';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { FlightArchiveOutbound } from '../ports/flight-archive.outbound.port.js';
import { makeFlightArchive } from './flight-archive.use-case.js';

const withSetting = (url: Option.Option<string>) =>
  Effect.provideService(FlightArchiveOutbound, FlightArchiveOutbound.of({ url }));

describe('the flight archive', () => {
  it.effect('answers the git URL the instance names', () =>
    Effect.gen(function* () {
      const archive = yield* makeFlightArchive;

      expect(yield* archive.read).toEqual({
        url: 'http://localhost:3000/smotastic/flight-archive.git',
      });
    }).pipe(withSetting(Option.some('http://localhost:3000/smotastic/flight-archive.git'))),
  );

  it.effect('answers no URL when the instance names none', () =>
    Effect.gen(function* () {
      const archive = yield* makeFlightArchive;

      expect(yield* archive.read).toEqual({ url: null });
    }).pipe(withSetting(Option.none())),
  );
});
