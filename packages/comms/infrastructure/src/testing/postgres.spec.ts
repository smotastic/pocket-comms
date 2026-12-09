import { describe, expect, it } from '@effect/vitest';
import { getContainerRuntimeClient } from 'testcontainers';
import { POSTGRES_QUOTA, startPostgres } from './postgres.js';

// The CI runner shares its VM with the deployed apps, so a test's container has a memory limit
// (pocket-factory ADR 0025): a runaway test then fails alone instead of starving the apps.
describe('the PostgreSQL test container', () => {
  it('runs with the memory and CPU limit of the quota', async () => {
    const container = await startPostgres();
    try {
      const client = await getContainerRuntimeClient();
      const { HostConfig } = await client.container.inspect(
        client.container.getById(container.getId()),
      );
      expect(HostConfig.Memory).toBe(POSTGRES_QUOTA.memory * 1024 ** 3);
      expect(HostConfig.NanoCpus).toBe(POSTGRES_QUOTA.cpu * 10 ** 9);
    } finally {
      await container.stop();
    }
  }, 120_000);
});
