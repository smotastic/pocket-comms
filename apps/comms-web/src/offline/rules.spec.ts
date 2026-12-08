import { describe, expect, it } from 'vitest';
import { SERVER_PATHS } from './rules.js';

describe('SERVER_PATHS', () => {
  it.each(['/api', '/api/v1/agents', '/docs', '/docs/openapi.json', '/health/live', '/login'])(
    'matches %s',
    (path) => expect(SERVER_PATHS.test(path)).toBe(true),
  );

  it.each(['/', '/agents/kirk', '/apis', '/documents', '/healthy', '/logbook'])(
    'does not match %s',
    (path) => expect(SERVER_PATHS.test(path)).toBe(false),
  );
});
