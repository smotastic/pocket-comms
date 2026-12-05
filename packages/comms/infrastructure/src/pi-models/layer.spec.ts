import { describe, expect, it } from '@effect/vitest';
import { PiModelsOutbound } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { layer } from './layer.js';

/** A fake Pi that prints `output`, and counts its runs in a file next to it. */
const fakePi = (output: string, code = 0) => {
  const folder = mkdtempSync(join(tmpdir(), 'comms-pi-'));
  const path = join(folder, 'pi');
  writeFileSync(
    path,
    `#!/bin/sh\necho run >> "${folder}/runs"\n[ "$1" = "--list-models" ] || exit 2\ncat <<'TABLE'\n${output}\nTABLE\nexit ${code}\n`,
  );
  chmodSync(path, 0o755);
  return path;
};

const TABLE = [
  'provider  model          context  max-out  thinking  images',
  'openai    gpt-6-luna     400K     128K     yes       yes',
].join('\n');

const list = (options: Parameters<typeof layer>[0]) =>
  PiModelsOutbound.use((port) => port.list).pipe(Effect.provide(layer(options)));

describe('the Pi models', () => {
  it.effect("reads Pi's list of models", () =>
    Effect.gen(function* () {
      expect(yield* list({ command: fakePi(TABLE) })).toEqual([
        { id: 'openai/gpt-6-luna', label: 'openai/gpt-6-luna' },
      ]);
    }),
  );

  it.effect('offers none when Pi fails or is missing', () =>
    Effect.gen(function* () {
      expect(yield* list({ command: fakePi(TABLE, 1) })).toEqual([]);
      expect(yield* list({ command: '/no/such/pi' })).toEqual([]);
    }),
  );

  it.effect('keeps a list for a while', () =>
    Effect.gen(function* () {
      const command = fakePi(TABLE);
      const port = yield* PiModelsOutbound.pipe(Effect.provide(layer({ command })));
      yield* port.list;
      yield* port.list;
      expect(readFileSync(join(command, '..', 'runs'), 'utf-8')).toBe('run\n');
    }),
  );
});
