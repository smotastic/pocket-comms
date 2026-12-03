import {
  LogbookOutbound,
  LogbookStoreError,
  type StampedLogbookEntry,
} from '@pocket-comms/comms-application';
import {
  activityOfEntry,
  LOGBOOK_KINDS,
  type ActivityEvent,
  type LogbookEntry,
} from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as PubSub from 'effect/PubSub';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';
import { SqlClient, type SqlError } from 'effect/sql';

// The logbook in PostgreSQL (ADR 0024): one append-only table, `comms.logbook`. Entries are only
// ever inserted; `seq` orders them and pages them.

const Row = Schema.Struct({
  // `bigserial` and the epoch arrive as text, so they stay exact.
  seq: Schema.NumberFromString,
  id: Schema.String,
  at: Schema.NumberFromString,
  kind: Schema.Literals(LOGBOOK_KINDS),
  type: Schema.String,
  planet: Schema.NullOr(Schema.String),
  text: Schema.String,
  details: Schema.Record(Schema.String, Schema.Unknown),
});

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

const toEntry = (row: (typeof Row)['Type']): LogbookEntry => ({
  ...row,
  planet: row.planet ?? undefined,
});

const storeError = (error: SqlError.SqlError | Schema.SchemaError) =>
  new LogbookStoreError({ reason: error.message });

export const layerPg = Layer.effect(
  LogbookOutbound,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const appended = yield* PubSub.unbounded<ReadonlyArray<StampedLogbookEntry>>();

    // Ordered by `logbook.seq`: a bare `seq` would name the text column below.
    const columns = sql`seq::text AS seq, id::text AS id,
      (extract(epoch FROM at) * 1000)::bigint::text AS at, kind, type, planet, text, details`;

    const select = (
      rows: Effect.Effect<ReadonlyArray<unknown>, SqlError.SqlError>,
    ): Effect.Effect<ReadonlyArray<LogbookEntry>, LogbookStoreError> =>
      rows.pipe(
        Effect.flatMap(decodeRows),
        Effect.map((decoded) => decoded.map(toEntry)),
        Effect.mapError(storeError),
      );

    const append = Effect.fn('Logbook.append')(function* (
      entries: ReadonlyArray<StampedLogbookEntry>,
    ) {
      if (entries.length === 0) return;
      yield* sql
        .withTransaction(
          Effect.forEach(
            entries,
            (entry) => sql`
              INSERT INTO comms.logbook (id, at, kind, type, planet, text, details)
              VALUES (${entry.id}, to_timestamp(${entry.at} / 1000.0), ${entry.kind}, ${entry.type},
                ${entry.planet ?? null}, ${entry.text}, ${JSON.stringify(entry.details)}::jsonb)
            `,
            { discard: true },
          ),
        )
        .pipe(Effect.mapError(storeError));
      yield* PubSub.publish(appended, entries);
    });

    return {
      setUp: true,
      append,
      page: Effect.fn('Logbook.page')(function* ({ planet, kind, before, limit }) {
        const filters = [
          ...(planet === undefined ? [] : [sql`planet = ${planet}`]),
          ...(kind === undefined ? [] : [sql`kind = ${kind}`]),
          ...(before === undefined ? [] : [sql`seq < ${before}`]),
        ];
        return yield* select(sql`
          SELECT ${columns} FROM comms.logbook
          WHERE ${sql.and(filters)}
          ORDER BY logbook.seq DESC LIMIT ${limit}
        `);
      }),
      lastPreflight: Effect.fn('Logbook.lastPreflight')(function* (planet: string) {
        const [last] = yield* select(sql`
          SELECT ${columns} FROM comms.logbook
          WHERE kind = 'preflight' AND planet = ${planet}
          ORDER BY logbook.seq DESC LIMIT 1
        `);
        return last?.type === 'go' || last?.type === 'no-go' ? last.type : undefined;
      }),
      agentEvents: Effect.fn('Logbook.agentEvents')(function* (since: number, limit: number) {
        const rows = yield* select(sql`
          SELECT ${columns} FROM comms.logbook
          WHERE kind = 'agents' AND type <> 'task-started'
            AND at >= to_timestamp(${since} / 1000.0)
          ORDER BY logbook.seq DESC LIMIT ${limit}
        `);
        return rows.flatMap((row): ReadonlyArray<ActivityEvent> => {
          const event = activityOfEntry(row);
          return event === undefined ? [] : [event];
        });
      }),
      appended: Stream.fromPubSub(appended),
    };
  }),
);
