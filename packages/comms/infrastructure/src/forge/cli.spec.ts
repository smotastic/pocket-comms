import { describe, expect, it } from '@effect/vitest';
import * as Effect from 'effect/Effect';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from './cli.js';

const script = (body: string) => {
  const folder = mkdtempSync(join(tmpdir(), 'comms-cli-'));
  const path = join(folder, 'fake');
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
};

describe('runCli', () => {
  it.effect('passes the arguments as they are and the environment of this one command', () =>
    Effect.gen(function* () {
      const fake = script('printf "%s|" "$@"; printf "%s" "$SECRET" >&2; exit 3');
      const answer = yield* runCli(fake, ['a b', '$(no shell)'], { env: { SECRET: 's3' } });
      expect(answer.stdout.toString()).toBe('a b|$(no shell)|');
      expect(answer.stderr).toBe('s3');
      expect(answer.code).toBe(3);
      expect(answer.missing).toBe(false);
    }),
  );

  it.effect('says when the program is not installed', () =>
    Effect.gen(function* () {
      const answer = yield* runCli(join(tmpdir(), 'no-such-program-here'), []);
      expect(answer.missing).toBe(true);
      expect(answer.code).not.toBe(0);
    }),
  );
});
