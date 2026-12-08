import { describe, expect, it } from '@effect/vitest';
import { ForgeUnavailableError } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiCli, splitAnswer } from './api.js';
import { runCli, type CliRunner } from './cli.js';

/** A fake `gh`: it records its arguments and the body file, and answers as told. */
const fakeGh = (answer: string) => {
  const folder = mkdtempSync(join(tmpdir(), 'comms-fake-gh-'));
  const program = join(folder, 'gh');
  writeFileSync(
    program,
    [
      '#!/bin/sh',
      `printf "%s\\n" "$@" > "${folder}/args"`,
      'previous=""',
      `for arg in "$@"; do if [ "$previous" = "--input" ]; then cat "$arg" > "${folder}/body"; echo "$arg" > "${folder}/bodyfile"; fi; previous="$arg"; done`,
      answer,
    ].join('\n'),
  );
  chmodSync(program, 0o755);
  const run: CliRunner = (_program, args, options) => runCli(program, args, options);
  const read = (name: string) =>
    existsSync(join(folder, name)) ? readFileSync(join(folder, name), 'utf8') : undefined;
  return { run, read };
};

const github = (run: CliRunner) =>
  apiCli({ program: 'gh', forgeName: 'GitHub', host: 'github.com', run });

describe('splitAnswer', () => {
  it('reads the status and the body after the headers', () => {
    expect(splitAnswer(Buffer.from('HTTP/2.0 201 Created\r\nX-A: b\r\n\r\n{"a":1}'))).toEqual({
      status: 201,
      body: Buffer.from('{"a":1}'),
    });
    expect(splitAnswer(Buffer.from('HTTP/1.1 204 No Content\n\n'))?.status).toBe(204);
    expect(splitAnswer(Buffer.from('{"a":1}'))).toBeUndefined();
  });
});

describe('the API of a forge through its CLI', () => {
  it.effect('sends a GET with the host, and answers with its status and body', () =>
    Effect.gen(function* () {
      const gh = fakeGh(
        `printf 'HTTP/2.0 200 OK\\r\\nContent-Type: application/json\\r\\n\\r\\n[1]'`,
      );

      const answer = yield* github(gh.run).request('GET', 'repos/a/b/issues', {
        deadline: '5 seconds',
        accept: 'application/vnd.github.diff',
      });

      expect(answer).toEqual({ status: 200, body: Buffer.from('[1]') });
      expect(gh.read('args')?.trim().split('\n')).toEqual([
        'api',
        '--hostname',
        'github.com',
        '--include',
        '--method',
        'GET',
        '--header',
        'Accept: application/vnd.github.diff',
        'repos/a/b/issues',
      ]);
    }),
  );

  it.effect('sends a body from a file of its own as JSON, and removes the file', () =>
    Effect.gen(function* () {
      const gh = fakeGh(`printf 'HTTP/2.0 201 Created\\r\\n\\r\\n{}'`);

      yield* github(gh.run).request('POST', 'repos/a/b/issues', {
        deadline: '5 seconds',
        body: { title: 'It\'s "$(rm -rf /)"' },
      });

      expect(JSON.parse(gh.read('body') ?? '')).toEqual({ title: 'It\'s "$(rm -rf /)"' });
      expect(gh.read('args')).toContain('--header\nContent-Type: application/json');
      expect(existsSync(gh.read('bodyfile')?.trim() ?? '')).toBe(false);
    }),
  );

  it.effect('answers a failed status as it is, though the CLI exits with 1', () =>
    Effect.gen(function* () {
      const gh = fakeGh(`printf 'HTTP/2.0 404 Not Found\\r\\n\\r\\n{}'; exit 1`);

      const answer = yield* github(gh.run).request('GET', 'repos/a/b', { deadline: '5 seconds' });

      expect(answer).toMatchObject({ status: 404 });
    }),
  );

  it.effect('says a body past the limit is too large', () =>
    Effect.gen(function* () {
      const gh = fakeGh(`printf 'HTTP/2.0 200 OK\\r\\n\\r\\n0123456789'`);

      const answer = yield* github(gh.run).request('GET', 'x', {
        deadline: '5 seconds',
        maxBytes: 5,
      });

      expect(answer).toEqual({ tooLarge: true });
    }),
  );

  it.effect('says when the CLI reaches no forge, or is not installed', () =>
    Effect.gen(function* () {
      const gh = fakeGh(`echo 'error connecting to github.com' >&2; exit 1`);

      expect(
        yield* github(gh.run).request('GET', 'x', { deadline: '5 seconds' }).pipe(Effect.flip),
      ).toEqual(
        new ForgeUnavailableError({
          reason: 'gh cannot reach GitHub at github.com: error connecting to github.com.',
        }),
      );
      const none: CliRunner = () =>
        Effect.succeed({ code: 1, stdout: Buffer.alloc(0), stderr: '', missing: true });
      expect(
        yield* github(none).request('GET', 'x', { deadline: '5 seconds' }).pipe(Effect.flip),
      ).toEqual(new ForgeUnavailableError({ reason: 'gh is not installed on this machine.' }));
    }),
  );
});
