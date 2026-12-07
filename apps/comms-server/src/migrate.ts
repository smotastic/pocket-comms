import { NodeRuntime } from '@effect/platform-node';
import { PgClient } from '@effect/sql-pg';
import { InstanceSettings, Logbook } from '@pocket-comms/comms-infrastructure';
import * as Effect from 'effect/Effect';
import * as Redacted from 'effect/Redacted';
import { homedir } from 'node:os';
import { openSettings } from './settings.js';

// The migration step of the server, run before it starts (ADR 0004, ADR 0024). Running it twice
// changes nothing the second time; without a database it has nothing to do. It reads the database
// URL from the settings folder, after the one-time import, so a first install migrates with the
// values it was given (ADR 0028).
const migrate = Effect.gen(function* () {
  const { opened } = yield* openSettings(process.env, homedir());
  const { databaseUrl } = InstanceSettings.typedSettings(yield* opened.settings.current, homedir());
  if (databaseUrl === undefined) {
    yield* Effect.logInfo('No logbook database: the database URL is not set.');
    return;
  }
  const applied = yield* Logbook.runMigrations.pipe(
    Effect.provide(PgClient.layer({ url: Redacted.make(databaseUrl) })),
  );
  yield* Effect.logInfo('Migrations applied').pipe(
    Effect.annotateLogs({ migrations: applied.map(([id, name]) => `${id}_${name}`) }),
  );
});

migrate.pipe(NodeRuntime.runMain);
