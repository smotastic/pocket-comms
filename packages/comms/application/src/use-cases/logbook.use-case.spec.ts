import { describe, expect, it } from '@effect/vitest';
import { LOGBOOK_PAGE, type LogbookEntry } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Queue from 'effect/Queue';
import { LogbookStoreError } from '../errors.js';
import { LogbookInbound } from '../ports/logbook.inbound.port.js';
import { fakeLayer, FakeState } from '../testing/fakes.js';
import { collect, settle } from '../testing/streams.js';
import { makeRecordLogbook } from './logbook-record.js';

const entry = (seq: number, overrides: Partial<LogbookEntry> = {}): LogbookEntry => ({
  id: `e${seq}`,
  seq,
  at: seq * 1_000,
  kind: 'missions',
  type: 'state',
  planet: 'app',
  text: `Entry ${seq}`,
  details: { secret: 'kept in the server' },
  ...overrides,
});

const withLogbook = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(LogbookInbound.layer));

describe('LogbookInbound.page', () => {
  it.effect('reads a page newest first, without the details, and says where older ones start', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.logbook = Array.from({ length: LOGBOOK_PAGE + 2 }, (_, index) => entry(index + 1));

      const first = yield* withLogbook(LogbookInbound.use((inbound) => inbound.page({})));
      const last = yield* withLogbook(
        LogbookInbound.use((inbound) => inbound.page({ before: first.next })),
      );

      expect(first.entries).toHaveLength(LOGBOOK_PAGE);
      expect(first.entries[0]).toEqual({
        id: `e${LOGBOOK_PAGE + 2}`,
        seq: LOGBOOK_PAGE + 2,
        at: (LOGBOOK_PAGE + 2) * 1_000,
        kind: 'missions',
        type: 'state',
        planet: 'app',
        text: `Entry ${LOGBOOK_PAGE + 2}`,
      });
      expect(first.next).toBe(3);
      expect(last).toMatchObject({ setUp: true, next: undefined });
      expect(last.entries.map((each) => each.seq)).toEqual([2, 1]);
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('filters by planet and kind', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.logbook = [entry(1), entry(2, { planet: 'web' }), entry(3, { kind: 'planets' })];

      const page = yield* withLogbook(
        LogbookInbound.use((inbound) => inbound.page({ planet: 'app', kind: 'missions' })),
      );

      expect(page.entries.map((each) => each.seq)).toEqual([1]);
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('says it is not set up without a database, and fails when it cannot be read', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.logbookSetUp = false;
      const off = yield* withLogbook(LogbookInbound.use((inbound) => inbound.page({})));
      state.logbookSetUp = true;
      state.logbookFailure = 'The database is down.';
      const failed = yield* withLogbook(LogbookInbound.use((inbound) => inbound.page({}))).pipe(
        Effect.flip,
      );

      expect(off).toEqual({ setUp: false, entries: [], next: undefined });
      expect(failed).toBeInstanceOf(LogbookStoreError);
    }).pipe(Effect.provide(fakeLayer())),
  );
});

describe('LogbookInbound.changes', () => {
  it.effect('emits at once and after every write', () =>
    Effect.gen(function* () {
      yield* withLogbook(
        Effect.gen(function* () {
          const changes = yield* collect(
            yield* LogbookInbound.use((inbound) => Effect.succeed(inbound.changes)),
          );
          expect(yield* Queue.take(changes)).toEqual({ at: null });
          yield* settle;
          const { record } = yield* makeRecordLogbook;
          yield* record([
            { kind: 'planets', type: 'registered', planet: 'app', text: 'app.', details: {} },
          ]);
          expect(yield* Queue.take(changes)).toEqual({ at: 0 });
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(fakeLayer())),
  );
});
