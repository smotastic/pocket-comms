import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Stream from 'effect/Stream';
import type { LogbookChangeDto, LogbookPageDto, LogbookPageInput } from '../dto/logbook.dto.js';
import type { LogbookStoreError } from '../errors.js';
import { makeLogbook } from '../use-cases/logbook.use-case.js';

// The inbound port of the logbook (ADR 0006, ADR 0024).

export class LogbookInbound extends Context.Service<
  LogbookInbound,
  {
    /** One page, newest first; not set up and empty without a database. */
    readonly page: (input: LogbookPageInput) => Effect.Effect<LogbookPageDto, LogbookStoreError>;
    /** One element at once, then one after every write. */
    readonly changes: Stream.Stream<LogbookChangeDto>;
  }
>()('comms/application/LogbookInbound') {
  static readonly layer = Layer.effect(LogbookInbound, makeLogbook);
}
