import { describe, expect, layer } from '@effect/vitest';
import { LogbookOutbound, type StampedLogbookEntry } from '@pocket-comms/comms-application';
import { activityEntry, type NewActivity } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import * as Stream from 'effect/Stream';
import { SqlClient } from 'effect/sql';
import { postgresLayer } from '../testing/postgres.js';
import { runMigrations } from './migrator.js';
import { layerPg } from './pg.js';

const migrated = Layer.effectDiscard(runMigrations).pipe(Layer.provideMerge(postgresLayer));
const logbook = layerPg.pipe(Layer.provideMerge(migrated));

let next = 0;
const stamped = (overrides: Partial<StampedLogbookEntry> = {}): StampedLogbookEntry => {
  next += 1;
  return {
    id: `00000000-0000-4000-8000-${String(next).padStart(12, '0')}`,
    at: 1_700_000_000_000 + next,
    kind: 'planets',
    type: 'registered',
    planet: 'app',
    text: 'app was registered.',
    details: { autonomy: 'manual' },
    ...overrides,
  };
};

const clear = SqlClient.SqlClient.use((sql) => sql`TRUNCATE comms.logbook`);

layer(logbook, { timeout: 120_000 })('Logbook.layerPg', (it) => {
  describe('append and page', () => {
    it.effect('keeps every entry with its fields and pages them newest first', () =>
      Effect.gen(function* () {
        yield* clear;
        const outbound = yield* LogbookOutbound;
        const first = stamped();
        const second = stamped({ kind: 'missions', type: 'state', planet: undefined });
        yield* outbound.append([first, second]);

        const page = yield* outbound.page({
          planet: undefined,
          kind: undefined,
          before: undefined,
          limit: 50,
        });

        expect(page.map(({ seq: _seq, ...entry }) => entry)).toEqual([second, first]);
        expect(page[0]?.seq).toBeGreaterThan(page[1]?.seq ?? Infinity);
      }),
    );

    it.effect('filters by planet and kind together, and pages older entries by seq', () =>
      Effect.gen(function* () {
        yield* clear;
        const outbound = yield* LogbookOutbound;
        const entries = [
          stamped({ planet: 'lens', kind: 'missions' }),
          stamped({ planet: 'lens', kind: 'missions' }),
          stamped({ planet: 'lens', kind: 'planets' }),
          stamped({ planet: 'home', kind: 'missions' }),
          stamped({ planet: 'lens', kind: 'missions' }),
        ];
        yield* outbound.append(entries);
        const query = { planet: 'lens', kind: 'missions' as const, before: undefined, limit: 2 };

        const newest = yield* outbound.page(query);
        const older = yield* outbound.page({ ...query, before: newest.at(-1)?.seq });

        expect(newest.map((entry) => entry.id)).toEqual([entries[4]?.id, entries[1]?.id]);
        expect(older.map((entry) => entry.id)).toEqual([entries[0]?.id]);
      }),
    );

    it.effect('emits each successful append', () =>
      Effect.gen(function* () {
        yield* clear;
        const outbound = yield* LogbookOutbound;
        const fiber = yield* outbound.appended.pipe(
          Stream.take(1),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        const entry = stamped();
        yield* outbound.append([entry]);

        expect(yield* Fiber.join(fiber)).toEqual([[entry]]);
      }),
    );
  });

  describe('reads', () => {
    it.effect("answers a planet's newest preflight result, none without one", () =>
      Effect.gen(function* () {
        yield* clear;
        const outbound = yield* LogbookOutbound;
        yield* outbound.append([
          stamped({ kind: 'preflight', type: 'go' }),
          stamped({ kind: 'preflight', type: 'no-go' }),
          stamped({ kind: 'preflight', type: 'go', planet: 'home' }),
        ]);

        expect(yield* outbound.lastPreflight('app')).toBe('no-go');
        expect(yield* outbound.lastPreflight('lens')).toBeUndefined();
      }),
    );

    it.effect('reads the agents entries since a time back as Activity events', () =>
      Effect.gen(function* () {
        yield* clear;
        const outbound = yield* LogbookOutbound;
        const change: NewActivity = {
          type: 'status',
          status: 'done',
          agent: {
            paneId: 'w1:p1',
            ref: 'kirk',
            name: 'kirk',
            workspace: 'feature',
            planet: 'app',
            worktree: undefined,
          },
        };
        const old = stamped({ ...activityEntry(change), at: 1_000 });
        const recent = stamped({ ...activityEntry(change), at: 5_000 });
        const started = stamped({ kind: 'agents', type: 'task-started', at: 6_000 });
        yield* outbound.append([old, recent, started]);

        expect(yield* outbound.agentEvents(2_000, 100)).toEqual([
          { ...change, id: recent.id, at: 5_000 },
        ]);
      }),
    );
  });
});

layer(postgresLayer, { timeout: 120_000 })('runMigrations', (it) => {
  it.effect('runs each migration once when two runners start at once', () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DROP SCHEMA IF EXISTS comms CASCADE`;
      const [a, b] = yield* Effect.all([runMigrations, runMigrations], { concurrency: 2 });
      expect([...a, ...b]).toEqual([[1, 'create_logbook']]);
      expect(yield* runMigrations).toEqual([]);
    }),
  );
});
