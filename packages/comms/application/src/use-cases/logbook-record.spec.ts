import { describe, expect, it } from '@effect/vitest';
import type { NewLogbookEntry } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import { TestClock } from 'effect/testing';
import { fakeLayer, FakeState } from '../testing/fakes.js';
import { makeRecordLogbook } from './logbook-record.js';

const registered: NewLogbookEntry = {
  kind: 'planets',
  type: 'registered',
  planet: 'app',
  text: 'app was registered.',
  details: { autonomy: 'manual' },
};

describe('makeRecordLogbook', () => {
  it.effect('stamps the entries with an id and the time and appends them in order', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      yield* TestClock.setTime(7_000);
      const { record } = yield* makeRecordLogbook;

      yield* record([registered, { ...registered, planet: 'web' }]);

      expect(state.logbook).toEqual([
        { ...registered, id: expect.any(String), at: 7_000, seq: 1 },
        { ...registered, planet: 'web', id: expect.any(String), at: 7_000, seq: 2 },
      ]);
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('loses the entries without failing when the logbook fails or is not set up', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      const { record } = yield* makeRecordLogbook;

      state.logbookFailure = 'The database is down.';
      yield* record([registered]);
      state.logbookFailure = undefined;
      state.logbookSetUp = false;
      yield* record([registered]);

      expect(state.logbook).toEqual([]);
    }).pipe(Effect.provide(fakeLayer())),
  );
});
