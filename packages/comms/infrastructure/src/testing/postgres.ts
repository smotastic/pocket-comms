import { PgClient } from '@effect/sql-pg';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';

/**
 * The limit of a test's PostgreSQL container: memory in GiB, CPUs in cores. The CI runner shares
 * its VM with the deployed apps, and a container a test starts has no other limit (pocket-factory
 * ADR 0025).
 */
export const POSTGRES_QUOTA = { memory: 0.5, cpu: 1 };

/** Starts a PostgreSQL 17 container with the limit of {@link POSTGRES_QUOTA}. */
export const startPostgres = () =>
  new PostgreSqlContainer('postgres:17-alpine').withResourcesQuota(POSTGRES_QUOTA).start();

/** A PostgreSQL 17 container for one test file, stopped when the layer is released. */
const postgresContainer = Effect.acquireRelease(Effect.promise(startPostgres), (container) =>
  Effect.promise(() => container.stop()),
);

export const postgresLayer = Layer.unwrap(
  Effect.map(postgresContainer, (container) =>
    PgClient.layer({ url: Redacted.make(container.getConnectionUri()) }),
  ),
);
