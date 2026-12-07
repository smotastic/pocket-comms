import { describe, expect, it } from '@effect/vitest';
import {
  GitHostOutbound,
  MemoryCoreOutbound,
  type MemoryCoreRemote,
} from '@pocket-comms/comms-application';
import type { Todo } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitEnvironment } from '../repositories/git.js';
import { layer } from './layer.js';

// The token over HTTP (spec 056, requirement 10): a git server behind basic auth proves that the
// token reaches git only in its environment, never in the clone's files or in an error.

const TOKEN = 'ghp_right-token-0123';
const WRONG = 'ghp_wrong-token-4567';

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  execFileSync('git', [...args], { cwd, env: gitEnvironment(process.env), encoding: 'utf-8' });

/** `git http-backend` behind basic auth: reads are open, a push needs `x-access-token:TOKEN`. */
const gitServer = () =>
  Effect.acquireRelease(
    Effect.callback<{ readonly url: string; readonly bare: string; close: () => void }>(
      (resume) => {
        const root = mkdtempSync(join(tmpdir(), 'comms-http-git-'));
        mkdirSync(join(root, 'me'));
        const bare = join(root, 'me', 'memory-core.git');
        git(join(root, 'me'), 'init', '-q', '--bare', '-b', 'main', 'memory-core.git');
        git(bare, 'config', 'http.receivepack', 'true');
        const allowed = `Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`;
        const server = createServer((request: IncomingMessage, response: ServerResponse) => {
          const [path = '/', query = ''] = (request.url ?? '/').split('?');
          const pushes = path.endsWith('git-receive-pack') || query.includes('git-receive-pack');
          if (pushes && request.headers.authorization !== allowed) {
            response.writeHead(401, { 'www-authenticate': 'Basic realm="git"' });
            response.end();
            return;
          }
          const cgi = spawn('git', ['http-backend'], {
            env: {
              ...gitEnvironment(process.env),
              GIT_PROJECT_ROOT: root,
              GIT_HTTP_EXPORT_ALL: '1',
              PATH_INFO: path,
              QUERY_STRING: query,
              REQUEST_METHOD: request.method ?? 'GET',
              CONTENT_TYPE: request.headers['content-type'] ?? '',
              REMOTE_USER: 'x-access-token',
            },
          });
          request.pipe(cgi.stdin);
          const chunks: Array<Buffer> = [];
          cgi.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
          cgi.on('close', () => {
            const out = Buffer.concat(chunks);
            const split = out.indexOf('\r\n\r\n');
            const head = out.subarray(0, split).toString('utf-8');
            let status = 200;
            const headers: Record<string, string> = {};
            for (const line of head.split('\r\n')) {
              const [name = '', ...rest] = line.split(': ');
              if (name.toLowerCase() === 'status') status = Number(rest.join(': ').split(' ')[0]);
              else if (name !== '') headers[name] = rest.join(': ');
            }
            response.writeHead(status, headers);
            response.end(out.subarray(split + 4));
          });
        });
        server.listen(0, '127.0.0.1', () => {
          const { port } = server.address() as AddressInfo;
          resume(
            Effect.succeed({
              url: `http://127.0.0.1:${port}/me/memory-core.git`,
              bare,
              close: () => server.close(),
            }),
          );
        });
      },
    ),
    (served) => Effect.sync(() => served.close()),
  );

const gitHost = Layer.succeed(
  GitHostOutbound,
  GitHostOutbound.of({
    identify: () => Effect.succeed({ id: 9, login: 'smotastic', email: undefined }),
  }),
);

const remoteOf = (url: string, token: string): MemoryCoreRemote => ({
  host: 'github',
  address: {
    server: new URL(url).origin,
    serverHost: new URL(url).host,
    path: 'me/memory-core',
    apiBase: `${new URL(url).origin}/api/v3`,
    cloneUrl: url,
  },
  token: Redacted.make(token),
});

const todo = (status: Todo['status']): Todo => ({
  id: 'disk',
  kind: 'todo',
  created: '2026-12-05T08:14:30.000Z',
  tags: [],
  status,
  source: 'alert',
  planet: 'pocket-cloud',
  alert: { fingerprint: 'disk', startsAt: '2026-12-05T08:14:00Z' },
  resolved: undefined,
  agent: undefined,
  from: undefined,
  title: 'Disk',
  labels: {},
  description: '',
  links: [],
  diagnosis: undefined,
});

describe('the memory core over HTTP', { timeout: 30_000 }, () => {
  it.effect('pushes with the token in git environment only, and recovers from a refused one', () =>
    Effect.gen(function* () {
      const served = yield* gitServer();
      const stateDir = mkdtempSync(join(tmpdir(), 'comms-state-'));
      const core = yield* MemoryCoreOutbound.pipe(
        Effect.provide(layer({ stateDir }).pipe(Layer.provide(gitHost))),
      );

      yield* core.connect(remoteOf(served.url, TOKEN), Effect.void);
      yield* core.write({ entries: [todo('open')] }, 'Add');
      expect(git(served.bare, 'log', '--format=%an <%ae>|%s', 'main').trim()).toBe(
        'smotastic <9+smotastic@users.noreply.127.0.0.1>|Add',
      );
      const config = readFileSync(join(stateDir, 'memory-core', '.git', 'config'), 'utf-8');
      expect(config).not.toContain(TOKEN);
      expect(config).not.toContain(Buffer.from(`x-access-token:${TOKEN}`).toString('base64'));

      // The token was revoked: the push is refused, the commit is kept, and no error shows it.
      yield* core.use(remoteOf(served.url, WRONG));
      const refused = yield* Effect.flip(core.write({ entries: [todo('done')] }, 'Done'));
      expect(refused._tag).toBe('MemoryCorePushError');
      expect(JSON.stringify(refused)).not.toContain(WRONG);
      expect(JSON.stringify(yield* core.connection)).not.toContain(WRONG);
      expect((yield* core.connection).status.state).toBe('failing');

      // A new token pushes the kept commit with the next write.
      yield* core.use(remoteOf(served.url, TOKEN));
      yield* core.write({ entries: [todo('done')] }, 'Again');
      expect(git(served.bare, 'log', '--format=%s', 'main').trim().split('\n')).toEqual([
        'Done',
        'Add',
      ]);
    }),
  );
});
