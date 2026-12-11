import { describe, expect, it } from '@effect/vitest';
import { ForgeUnavailableError } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli, type CliRunner } from './cli.js';
import { teaConfigPath, teaConnection, teaStatus, teaToken } from './tea.js';

const LOGIN = { name: 'local', url: 'http://localhost:3000', host: 'localhost', user: 'smotastic' };

/** A fake `tea` executable: it records its arguments and the body file, and answers as told. */
const fakeTea = (answer: string) => {
  const folder = mkdtempSync(join(tmpdir(), 'comms-fake-tea-'));
  const program = join(folder, 'tea');
  writeFileSync(
    program,
    [
      '#!/bin/sh',
      `printf "%s\\n" "$@" > "${folder}/args"`,
      `for arg in "$@"; do case "$arg" in @*) cat "\${arg#@}" > "${folder}/body"; echo "\${arg#@}" > "${folder}/bodyfile";; esac; done`,
      answer,
    ].join('\n'),
  );
  chmodSync(program, 0o755);
  const run: CliRunner = (_program, args, options) => runCli(program, args, options);
  const read = (name: string) =>
    existsSync(join(folder, name)) ? readFileSync(join(folder, name), 'utf8') : undefined;
  return { run, read };
};

describe('the tea connection', () => {
  it.effect('sends a GET through tea api with the login, and answers with its status', () =>
    Effect.gen(function* () {
      const tea = fakeTea(
        `printf 'HTTP/1.1 200 OK\\nContent-Type: application/json\\n' >&2; printf '[{"number":5}]'`,
      );
      const connection = teaConnection(LOGIN, { run: tea.run });

      const response = yield* connection.request(
        'GET',
        '/repos/a/b/issues?page=1',
        undefined,
        '5 seconds',
      );

      expect(response.status).toBe(200);
      expect(yield* Effect.promise(() => response.json())).toEqual([{ number: 5 }]);
      expect(tea.read('args')?.trim().split('\n')).toEqual([
        'api',
        '--login',
        'local',
        '--include',
        '--method',
        'GET',
        '/repos/a/b/issues?page=1',
      ]);
      expect(connection.base).toBe('http://localhost:3000');
    }),
  );

  it.effect('sends a body from a file of its own, and removes the file', () =>
    Effect.gen(function* () {
      const tea = fakeTea(`printf 'HTTP/1.1 201 Created\\n' >&2; printf '{"number":9}'`);

      const response = yield* teaConnection(LOGIN, { run: tea.run }).request(
        'POST',
        '/repos/a/b/issues',
        { title: 'It\'s "$(rm -rf /)"', body: '{owner}' },
        '5 seconds',
      );

      expect(response.status).toBe(201);
      expect(JSON.parse(tea.read('body') ?? '')).toEqual({
        title: 'It\'s "$(rm -rf /)"',
        body: '{owner}',
      });
      expect(tea.read('args')).toContain('--data\n@');
      expect(existsSync(tea.read('bodyfile')?.trim() ?? '')).toBe(false);
    }),
  );

  it.effect('answers a 404 as Gitea did, though tea ends with 0', () =>
    Effect.gen(function* () {
      const tea = fakeTea(`printf 'HTTP/1.1 404 Not Found\\n' >&2; printf '{"message":"no"}'`);

      const response = yield* teaConnection(LOGIN, { run: tea.run }).request(
        'GET',
        '/repos/a/b',
        undefined,
        '5 seconds',
      );

      expect(response.status).toBe(404);
    }),
  );

  it.effect("downloads a page of the login's own server through tea api (spec 071)", () =>
    Effect.gen(function* () {
      const tea = fakeTea(`printf 'HTTP/1.1 200 OK\\n' >&2; printf 'firmware\\000bytes'`);
      const connection = teaConnection(
        { ...LOGIN, url: 'https://git.work.test/gitea/' },
        { run: tea.run },
      );

      const response = yield* connection.download(
        '/a/b/releases/download/v1/app-1.bin',
        '5 seconds',
      );

      expect(response.status).toBe(200);
      expect(new Uint8Array(yield* Effect.promise(() => response.arrayBuffer()))).toEqual(
        new Uint8Array(Buffer.from('firmware\0bytes')),
      );
      expect(tea.read('args')?.trim().split('\n')).toEqual([
        'api',
        '--login',
        'local',
        '--include',
        '--method',
        'GET',
        'https://git.work.test/gitea/a/b/releases/download/v1/app-1.bin',
      ]);
    }),
  );

  it.effect('fails a download that tea ended with an error, though it began with 200', () =>
    Effect.gen(function* () {
      // A dropped connection: the status line and a part of the bytes are there already.
      const tea = fakeTea(`printf 'HTTP/1.1 200 OK\\n' >&2; printf 'firm'; exit 1`);

      const error = yield* teaConnection(LOGIN, { run: tea.run })
        .download('/a/b/releases/download/v1/app-1.bin', '5 seconds')
        .pipe(Effect.flip);

      expect(error).toEqual(
        new ForgeUnavailableError({
          reason: 'tea did not finish a download from Gitea at http://localhost:3000.',
        }),
      );
    }),
  );

  it.effect('says when a download reaches no Gitea', () =>
    Effect.gen(function* () {
      const error = yield* teaConnection(LOGIN, { run: fakeTea('exit 1').run })
        .download('/a/b/releases/download/v1/app-1.bin', '5 seconds')
        .pipe(Effect.flip);

      expect(error).toBeInstanceOf(ForgeUnavailableError);
    }),
  );

  it.effect('says when tea reaches no Gitea, or is not installed', () =>
    Effect.gen(function* () {
      const failing = fakeTea(`echo 'dial tcp: connection refused' >&2; exit 1`);
      const missing: CliRunner = () =>
        Effect.succeed({ code: 1, stdout: Buffer.from(''), stderr: '', missing: true });

      const unreachable = yield* teaConnection(LOGIN, { run: failing.run })
        .request('GET', '/repos/a/b', undefined, '5 seconds')
        .pipe(Effect.flip);
      const notInstalled = yield* teaConnection(LOGIN, { run: missing })
        .request('GET', '/repos/a/b', undefined, '5 seconds')
        .pipe(Effect.flip);

      expect(unreachable).toEqual(
        new ForgeUnavailableError({
          reason: 'tea cannot reach Gitea at http://localhost:3000 with its login local.',
        }),
      );
      expect(notInstalled).toEqual(
        new ForgeUnavailableError({ reason: 'tea is not installed on this machine.' }),
      );
    }),
  );

  it.live(
    "uploads a form with the token of the login in tea's config, and follows no redirect",
    () =>
      Effect.gen(function* () {
        const seen: Array<{ url?: string; authorization?: string; type?: string }> = [];
        const server = yield* Effect.acquireRelease(
          Effect.callback<{ url: string; close: () => void }>((resume) => {
            const http = createServer((request, response) => {
              seen.push({
                url: request.url,
                authorization: request.headers.authorization,
                type: request.headers['content-type'],
              });
              request.resume();
              response.writeHead(request.url?.endsWith('/moved') === true ? 302 : 201, {
                location: 'http://elsewhere.test/',
              });
              response.end('{}');
            });
            http.listen(0, '127.0.0.1', () => {
              const { port } = http.address() as AddressInfo;
              resume(
                Effect.succeed({ url: `http://127.0.0.1:${port}`, close: () => http.close() }),
              );
            });
          }),
          (http) => Effect.sync(() => http.close()),
        );
        const configPath = join(mkdtempSync(join(tmpdir(), 'comms-tea-config-')), 'config.yml');
        writeFileSync(
          configPath,
          [
            'logins:',
            '    - name: other',
            '      url: http://other.test',
            '      token: not-this-one',
            '    - name: local',
            `      url: ${server.url}`,
            '      token: "upload-token-42"',
            'preferences:',
            '    editor: false',
          ].join('\n'),
        );
        const connection = teaConnection(
          { ...LOGIN, url: server.url },
          { run: fakeTea('exit 1').run, configPath },
        );
        const form = new FormData();
        form.append('attachment', new Blob(['png']), 'a.png');

        const created = yield* connection.upload('/repos/a/b/issues/1/assets', form, '5 seconds');
        const moved = yield* connection.upload('/moved', form, '5 seconds');

        expect(created.status).toBe(201);
        expect(moved.status).toBe(302);
        expect(seen).toEqual([
          {
            url: '/api/v1/repos/a/b/issues/1/assets',
            authorization: 'token upload-token-42',
            type: expect.stringContaining('multipart/form-data'),
          },
          expect.objectContaining({ url: '/api/v1/moved' }),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("refuses an upload when tea's config has no token for the login", () =>
    Effect.gen(function* () {
      const error = yield* teaConnection(LOGIN, {
        run: fakeTea('exit 1').run,
        configPath: join(tmpdir(), 'no-such-tea-config.yml'),
      })
        .upload('/repos/a/b/issues/1/assets', new FormData(), '5 seconds')
        .pipe(Effect.flip);

      expect(error).toEqual(
        new ForgeUnavailableError({ reason: "tea's login local has no token to upload with." }),
      );
    }),
  );
});

describe('reading tea', () => {
  it('reads the status line tea api -i writes', () => {
    expect(teaStatus('HTTP/1.1 404 Not Found\nContent-Type: x\n')).toBe(404);
    expect(teaStatus('Error: no login\n')).toBeUndefined();
  });

  it("reads one login's token, and none of another section", () => {
    const config = [
      'logins:',
      '    - name: local',
      '      token: abc',
      '    - name: work',
      "      token: ''",
      'other:',
      '    - name: local2',
      '      token: nope',
    ].join('\n');
    expect(teaToken(config, 'local')).toBe('abc');
    expect(teaToken(config, 'work')).toBeUndefined();
    expect(teaToken(config, 'local2')).toBeUndefined();
  });

  it("finds tea's config below XDG_CONFIG_HOME first", () => {
    expect(teaConfigPath({ XDG_CONFIG_HOME: '/x' })).toBe('/x/tea/config.yml');
    expect(teaConfigPath({})).toMatch(/tea\/config\.yml$/u);
  });
});
