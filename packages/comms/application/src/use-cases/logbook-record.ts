import type { NewLogbookEntry } from '@pocket-comms/comms-domain';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { LogbookOutbound } from '../ports/logbook.outbound.port.js';

// Every write to the logbook goes through here. A failed write never fails what is being recorded
// (ADR 0024): it is logged, and the entries are lost.

export const makeRecordLogbook = Effect.gen(function* () {
  const logbookOutbound = yield* LogbookOutbound;

  const record = Effect.fn('Logbook.record')(function* (entries: ReadonlyArray<NewLogbookEntry>) {
    if (entries.length === 0 || !logbookOutbound.setUp) return;
    const at = yield* Clock.currentTimeMillis;
    yield* logbookOutbound
      .append(entries.map((entry) => ({ ...entry, id: crypto.randomUUID(), at })))
      .pipe(
        Effect.catchTag('LogbookStoreError', (error) =>
          Effect.logError('Logbook entries lost').pipe(
            Effect.annotateLogs({
              reason: error.reason,
              entries: entries.map((entry) => `${entry.kind}/${entry.type}`).join(', '),
            }),
          ),
        ),
      );
  });

  return { record };
});
