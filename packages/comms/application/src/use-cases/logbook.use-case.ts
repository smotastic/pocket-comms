import { LOGBOOK_PAGE } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import type { LogbookChangeDto, LogbookPageDto, LogbookPageInput } from '../dto/logbook.dto.js';
import { LogbookOutbound } from '../ports/logbook.outbound.port.js';

// Reading the logbook (ADR 0024): pages newest first, by planet and kind, and a tick after every
// write so the phone reads its pages again.

export const makeLogbook = Effect.gen(function* () {
  const logbookOutbound = yield* LogbookOutbound;

  const page = Effect.fn('Logbook.page')(function* (input: LogbookPageInput) {
    if (!logbookOutbound.setUp) {
      return { setUp: false, entries: [], next: undefined } satisfies LogbookPageDto;
    }
    // One more than a page tells whether older entries exist.
    const read = yield* logbookOutbound.page({
      planet: input.planet,
      kind: input.kind,
      before: input.before,
      limit: LOGBOOK_PAGE + 1,
    });
    const entries = read
      .slice(0, LOGBOOK_PAGE)
      .map(({ id, seq, at, kind, type, planet, text }) => ({
        id,
        seq,
        at,
        kind,
        type,
        planet,
        text,
      }));
    return {
      setUp: true,
      entries,
      next: read.length > LOGBOOK_PAGE ? entries.at(-1)?.seq : undefined,
    } satisfies LogbookPageDto;
  });

  const changes: Stream.Stream<LogbookChangeDto> = Stream.concat(
    Stream.succeed<LogbookChangeDto>({ at: null }),
    logbookOutbound.appended.pipe(
      Stream.map((entries) => ({ at: Math.max(...entries.map((entry) => entry.at)) })),
    ),
  );

  return { page, changes };
});
