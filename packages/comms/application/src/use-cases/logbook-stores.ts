import {
  autopilotEntries,
  EMPTY_AUTOPILOT,
  EMPTY_MISSIONS,
  missionEntries,
  planetEntries,
  type NewLogbookEntry,
} from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Semaphore from 'effect/Semaphore';
import { AutopilotOutbound } from '../ports/autopilot.outbound.port.js';
import { MissionsOutbound } from '../ports/missions.outbound.port.js';
import { PlanetsOutbound } from '../ports/planets.outbound.port.js';
import { makeRecordLogbook } from './logbook-record.js';

// The logbook observes the planets, missions and Autopilot files (ADR 0024): each store records
// what changed between the value it last saved and the one it saves now. One save at a time, so
// the entries follow the order of the saves; a failed save records nothing.

const observed = <A, E, R>(
  initial: A | undefined,
  save: (next: A) => Effect.Effect<void, E, R>,
  changes: (before: A | undefined, after: A) => ReadonlyArray<NewLogbookEntry>,
) =>
  Effect.gen(function* () {
    const { record } = yield* makeRecordLogbook;
    const lock = yield* Semaphore.make(1);
    let last: A | undefined = initial;
    return (next: A) =>
      lock.withPermit(
        Effect.gen(function* () {
          yield* save(next);
          const before = last;
          last = next;
          yield* record(changes(before, next));
        }),
      );
  });

const planets = Layer.effect(
  PlanetsOutbound,
  Effect.gen(function* () {
    const inner = yield* PlanetsOutbound;
    const save = yield* observed(
      Option.getOrUndefined(yield* inner.load),
      inner.save,
      planetEntries,
    );
    return { ...inner, save };
  }),
);

const missions = Layer.effect(
  MissionsOutbound,
  Effect.gen(function* () {
    const inner = yield* MissionsOutbound;
    const save = yield* observed(yield* inner.load, inner.save, (before, after) =>
      missionEntries(before ?? EMPTY_MISSIONS, after),
    );
    return { ...inner, save };
  }),
);

const autopilot = Layer.effect(
  AutopilotOutbound,
  Effect.gen(function* () {
    const inner = yield* AutopilotOutbound;
    const save = yield* observed(yield* inner.load, inner.save, (before, after) =>
      autopilotEntries(before ?? EMPTY_AUTOPILOT, after),
    );
    return { ...inner, save };
  }),
);

/** The planets, missions and Autopilot stores, each recording its changes in the logbook. */
export const logbookStoresLayer = Layer.mergeAll(planets, missions, autopilot);
