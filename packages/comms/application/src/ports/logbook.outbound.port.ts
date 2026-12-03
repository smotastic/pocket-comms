import type {
  ActivityEvent,
  LogbookEntry,
  LogbookKind,
  PreflightResult,
} from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import type * as Stream from 'effect/Stream';
import type { LogbookStoreError } from '../errors.js';

/** An entry with its id and time, before the logbook gives it its place. */
export type StampedLogbookEntry = Omit<LogbookEntry, 'seq'>;

/** Which entries a page holds: of one planet, of one kind, older than `before`. */
export interface LogbookQuery {
  readonly planet: string | undefined;
  readonly kind: LogbookKind | undefined;
  /** Only entries whose `seq` is lower; none for the newest. */
  readonly before: number | undefined;
  readonly limit: number;
}

/**
 * The logbook (ADR 0024): an append-only record in its own database. Without a database it is not
 * set up: it keeps nothing and every read is empty.
 */
export class LogbookOutbound extends Context.Service<
  LogbookOutbound,
  {
    readonly setUp: boolean;
    /** Adds the entries at the end, in order. */
    readonly append: (
      entries: ReadonlyArray<StampedLogbookEntry>,
    ) => Effect.Effect<void, LogbookStoreError>;
    /** The entries the query names, newest first. */
    readonly page: (
      query: LogbookQuery,
    ) => Effect.Effect<ReadonlyArray<LogbookEntry>, LogbookStoreError>;
    /** The result of the planet's newest preflight entry; none when it has none. */
    readonly lastPreflight: (
      planet: string,
    ) => Effect.Effect<PreflightResult | undefined, LogbookStoreError>;
    /** The agents entries Activity shows, at `since` or later, newest first, at most `limit`. */
    readonly agentEvents: (
      since: number,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<ActivityEvent>, LogbookStoreError>;
    /** The entries of every successful append. */
    readonly appended: Stream.Stream<ReadonlyArray<StampedLogbookEntry>>;
  }
>()('comms/application/LogbookOutbound') {}
