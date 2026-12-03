import { PREFLIGHT_WATCH_MS, preflightEntry } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Semaphore from 'effect/Semaphore';
import * as Stream from 'effect/Stream';
import type { PreflightDto } from '../dto/task.dto.js';
import type { PlanetNotFoundError } from '../errors.js';
import { LogbookOutbound } from '../ports/logbook.outbound.port.js';
import { makeRecordLogbook } from './logbook-record.js';
import { makePlanetRegistry } from './planet-registry.js';

// The background preflight check (ADR 0024, amending ADR 0018): every planet's preflight is
// computed again every few minutes and after every merge, whether or not the owner looks, and the
// logbook gets an entry whenever go or no-go differs from the planet's last one there.

export const makePreflightWatch = (
  preflight: (name: string, fresh: boolean) => Effect.Effect<PreflightDto, PlanetNotFoundError>,
) =>
  Effect.gen(function* () {
    const logbookOutbound = yield* LogbookOutbound;
    if (!logbookOutbound.setUp) return;
    const { record } = yield* makeRecordLogbook;
    const { registry } = yield* makePlanetRegistry;
    // One check at a time, so two checks of a planet never both see the same last entry.
    const lock = yield* Semaphore.make(1);

    const check = (name: string) =>
      lock
        .withPermit(
          Effect.gen(function* () {
            const last = yield* logbookOutbound.lastPreflight(name);
            const entry = preflightEntry(name, yield* preflight(name, true), last);
            if (entry !== undefined) yield* record([entry]);
          }),
        )
        .pipe(
          // Any failure, a defect too, ends only this check, never the background loop.
          Effect.catchCause((cause) =>
            Effect.logWarning('Preflight not checked', cause).pipe(
              Effect.annotateLogs({ planet: name }),
            ),
          ),
          Effect.withSpan('Preflight.watch'),
        );

    const checkAll = registry.pipe(
      Effect.flatMap(({ planets }) =>
        Effect.forEach(planets, ({ name }) => check(name), { discard: true }),
      ),
    );

    yield* Effect.sleep(PREFLIGHT_WATCH_MS).pipe(
      Effect.andThen(checkAll),
      Effect.forever,
      Effect.forkScoped,
    );

    // A mission that merged changes its planet's default branch, so its preflight may change.
    yield* logbookOutbound.appended.pipe(
      Stream.flattenIterable,
      Stream.filter(
        (entry) =>
          entry.kind === 'missions' &&
          entry.type === 'state' &&
          entry.details['to'] === 'merged' &&
          entry.planet !== undefined,
      ),
      Stream.runForEach((entry) =>
        entry.planet === undefined ? Effect.void : check(entry.planet),
      ),
      Effect.forkScoped,
    );
  });
