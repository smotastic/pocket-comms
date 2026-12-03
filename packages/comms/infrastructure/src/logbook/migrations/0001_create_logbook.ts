import * as Effect from 'effect/Effect';
import { SqlClient } from 'effect/sql';

// Forward-only and additive (ADR 0004). A migration imports no domain or application code, so it
// stays unchanged while the code evolves. The constraints protect data integrity only; the kinds,
// types and texts are domain rules.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE SCHEMA IF NOT EXISTS comms`;
  yield* sql`
    CREATE TABLE comms.logbook (
      seq bigserial PRIMARY KEY,
      id uuid NOT NULL UNIQUE,
      at timestamptz NOT NULL,
      kind text NOT NULL,
      type text NOT NULL,
      planet text,
      text text NOT NULL,
      details jsonb NOT NULL
    )
  `;
  yield* sql`CREATE INDEX logbook_planet_idx ON comms.logbook (planet, seq)`;
  yield* sql`CREATE INDEX logbook_kind_idx ON comms.logbook (kind, seq)`;
});
