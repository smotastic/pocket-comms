import { NodeRuntime } from '@effect/platform-node';
import { PgClient } from '@effect/sql-pg';
import { Logbook } from '@pocket-comms/comms-infrastructure';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { serverConfig } from './config.js';

// The migration step of the server, run before it starts (ADR 0004, ADR 0024). Running it twice
// changes nothing the second time; without a database it has nothing to do.
const program = Effect.gen(function* () {
  const { databaseUrl } = yield* serverConfig;
  if (Option.isNone(databaseUrl)) {
    yield* Effect.logInfo('No logbook database: COMMS_DATABASE_URL is not set.');
    return;
  }
  const applied = yield* Logbook.runMigrations.pipe(
    Effect.provide(PgClient.layer({ url: databaseUrl.value })),
  );
  yield* Effect.logInfo('Migrations applied').pipe(
    Effect.annotateLogs({ migrations: applied.map(([id, name]) => `${id}_${name}`) }),
  );
});

program.pipe(NodeRuntime.runMain);
