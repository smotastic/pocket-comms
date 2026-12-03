import * as Effect from 'effect/Effect';
import { Migrator, SqlClient } from 'effect/sql';
import createLogbook from './migrations/0001_create_logbook.js';

/** Every migration of the logbook, by `<id>_<name>`. A static map, so the build needs no globbing. */
export const migrations = {
  '0001_create_logbook': createLogbook,
};

// The migrations table lives in the service's own schema, so the history moves with it.
const MIGRATIONS_TABLE = 'comms.effect_sql_migrations';

const run = Migrator.make({});

// Any constant works; it only has to be the same for every runner of this service.
const MIGRATION_LOCK_KEY = 730_043;

/**
 * Runs the pending migrations and returns the ones it ran. The `Migrator` creates its table
 * outside its lock, so two first-time runners would race: one locked transaction creates the
 * schema and the table first, with the columns the `Migrator` creates itself.
 */
export const runMigrations = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK_KEY})`;
      yield* sql`CREATE SCHEMA IF NOT EXISTS comms`;
      yield* sql`
        CREATE TABLE IF NOT EXISTS ${sql(MIGRATIONS_TABLE)} (
          migration_id integer PRIMARY KEY,
          created_at timestamp with time zone NOT NULL DEFAULT now(),
          name text NOT NULL
        )
      `;
    }),
  );
  return yield* run({ loader: Migrator.fromRecord(migrations), table: MIGRATIONS_TABLE });
});
