import { describe, expect, it } from '@effect/vitest';
import { FlightArchiveOutbound } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { layerSetting } from './layer.js';

describe('the flight archive setting', () => {
  it.effect('gives the git URL the instance names', () =>
    Effect.gen(function* () {
      const { url } = yield* FlightArchiveOutbound;

      expect(url).toEqual(Option.some('http://localhost:3000/smotastic/flight-archive.git'));
    }).pipe(
      Effect.provide(
        layerSetting(Option.some('http://localhost:3000/smotastic/flight-archive.git')),
      ),
    ),
  );

  it.effect('gives none when the instance names none', () =>
    Effect.gen(function* () {
      const { url } = yield* FlightArchiveOutbound;

      expect(Option.isNone(url)).toBe(true);
    }).pipe(Effect.provide(layerSetting(Option.none()))),
  );
});
