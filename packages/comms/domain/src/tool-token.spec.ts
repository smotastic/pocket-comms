import { describe, expect, it } from '@effect/vitest';
import * as Result from 'effect/Result';
import { TOOL_TOKEN_PREFIX, toolTokenNameOf, validateToolTokenName } from './tool-token.js';

describe('validateToolTokenName', () => {
  it('answers a name of lowercase letters, digits and dashes, trimmed', () => {
    expect(validateToolTokenName('  pocket-bridge ')).toEqual(Result.succeed('pocket-bridge'));
  });

  it.each(['', 'Bridge', 'pocket bridge', '-bridge', 'bridge-', 'a'.repeat(41), 'bridge@home'])(
    'refuses %j',
    (name) => {
      const result = validateToolTokenName(name);
      expect(Result.isFailure(result) && result.failure.issues[0]?.field).toBe('name');
    },
  );
});

describe('toolTokenNameOf', () => {
  it('reads the name back from a sealed secret name', () => {
    expect(toolTokenNameOf(`${TOOL_TOKEN_PREFIX}pocket-bridge`)).toBe('pocket-bridge');
  });

  it('answers none for another secret or a bad name', () => {
    expect(toolTokenNameOf('buddyToken@m5-stopwatch')).toBeUndefined();
    expect(toolTokenNameOf(`${TOOL_TOKEN_PREFIX}Bad Name`)).toBeUndefined();
  });
});
