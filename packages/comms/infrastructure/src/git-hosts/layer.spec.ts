import { describe, expect, it } from '@effect/vitest';
import { GitHostOutbound, GitHostRefusedError } from '@pocket-comms/comms-application';
import { parseRepositoryUrl, type GitHost } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Redacted from 'effect/Redacted';
import * as Result from 'effect/Result';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { layer } from './layer.js';

const TOKEN = 'tok-0123456789-secret';

interface Seen {
  readonly path: string;
  readonly headers: IncomingMessage['headers'];
}

type Route = (path: string) => { status: number; body?: unknown };

/** A stand-in git host: its API answers by path, and it records what it was asked. */
const fakeHost = (route: Route) =>
  Effect.acquireRelease(
    Effect.callback<{ readonly server: string; readonly seen: Array<Seen>; close: () => void }>(
      (resume) => {
        const seen: Array<Seen> = [];
        const server = createServer((request: IncomingMessage, response: ServerResponse) => {
          const path = request.url ?? '/';
          seen.push({ path, headers: request.headers });
          const { status, body } = route(path);
          response.writeHead(status, { 'content-type': 'application/json' });
          response.end(body === undefined ? '' : JSON.stringify(body));
        });
        server.listen(0, '127.0.0.1', () => {
          const { port } = server.address() as AddressInfo;
          resume(
            Effect.succeed({
              server: `http://127.0.0.1:${port}`,
              seen,
              close: () => server.close(),
            }),
          );
        });
      },
    ),
    (host) => Effect.sync(() => host.close()),
  );

const identify = (host: GitHost, url: string, token = TOKEN) =>
  Effect.gen(function* () {
    const address = parseRepositoryUrl(host, url);
    if (Result.isFailure(address)) return yield* Effect.die(address.failure);
    const gitHostOutbound = yield* GitHostOutbound;
    return yield* gitHostOutbound.identify(host, address.success, Redacted.make(token));
  }).pipe(Effect.provide(layer({ timeout: '2 seconds' })));

const refusal = (effect: Effect.Effect<unknown, GitHostRefusedError>) =>
  Effect.map(Effect.flip(effect), (error) => error.reason);

describe('the Gitea adapter', () => {
  it.effect('reads the user when it may push, with the token in its header', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeHost((path) =>
        path === '/api/v1/user'
          ? {
              status: 200,
              body: { id: 3, login: 'mission-bot', full_name: '', email: 'bot@example.com' },
            }
          : path === '/api/v1/repos/me/memory-core'
            ? { status: 200, body: { permissions: { push: true } } }
            : { status: 404 },
      );

      const user = yield* identify('gitea', `${gitea.server}/me/memory-core.git`);

      expect(user).toEqual({ id: 3, login: 'mission-bot', email: 'bot@example.com' });
      expect(gitea.seen.map((seen) => seen.headers.authorization)).toEqual([
        `token ${TOKEN}`,
        `token ${TOKEN}`,
      ]);
    }),
  );

  it.effect('refuses a token without push rights, with a hint', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeHost((path) =>
        path === '/api/v1/user'
          ? { status: 200, body: { login: 'reader' } }
          : { status: 200, body: { permissions: { push: false } } },
      );

      expect(yield* refusal(identify('gitea', `${gitea.server}/me/memory-core`))).toBe(
        'Gitea refused the token: it has no write access to me/memory-core. Give it write:repository and write access to the repository.',
      );
    }),
  );
});

describe('the GitHub adapter', () => {
  it.effect('reads the user of a GitHub Enterprise server below /api/v3', () =>
    Effect.gen(function* () {
      const github = yield* fakeHost((path) =>
        path === '/api/v3/user'
          ? { status: 200, body: { id: 1234, login: 'smotastic', name: null, email: null } }
          : path === '/api/v3/repos/smotastic/memory-core'
            ? { status: 200, body: { permissions: { admin: true, push: true } } }
            : { status: 404 },
      );

      const user = yield* identify('github', `${github.server}/smotastic/memory-core.git`);

      expect(user).toEqual({ id: 1234, login: 'smotastic' });
      expect(github.seen[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
      expect(github.seen[0]?.headers['user-agent']).toBe('pocket-comms');
    }),
  );

  it.effect('says the token was refused on a 401, without the token', () =>
    Effect.gen(function* () {
      const github = yield* fakeHost(() => ({ status: 401, body: { message: 'Bad credentials' } }));

      const reason = yield* refusal(identify('github', `${github.server}/a/b`));

      expect(reason).toBe('GitHub refused the token.');
      expect(reason).not.toContain(TOKEN);
    }),
  );

  it.effect('says the repository was not found on its server', () =>
    Effect.gen(function* () {
      const github = yield* fakeHost((path) =>
        path === '/api/v3/user' ? { status: 200, body: { login: 'a' } } : { status: 404 },
      );

      expect(yield* refusal(identify('github', `${github.server}/a/missing`))).toMatch(
        /^The repository a\/missing was not found on 127\.0\.0\.1:\d+, or the token cannot see it\.$/u,
      );
    }),
  );

  it.effect('refuses a token without write access, with the right it needs', () =>
    Effect.gen(function* () {
      const github = yield* fakeHost((path) =>
        path === '/api/v3/user'
          ? { status: 200, body: { login: 'a' } }
          : { status: 200, body: { permissions: { pull: true, push: false } } },
      );

      expect(yield* refusal(identify('github', `${github.server}/a/b`))).toBe(
        'GitHub refused the token: it has no write access to a/b. Give it Contents: read and write on the repository.',
      );
    }),
  );
});

describe('the GitLab adapter', () => {
  it.effect('reads the user of a project in a subgroup, with a Developer role', () =>
    Effect.gen(function* () {
      const gitlab = yield* fakeHost((path) =>
        path === '/api/v4/user'
          ? {
              status: 200,
              body: {
                id: 7,
                username: 'nils',
                name: 'Nils',
                commit_email: 'nils@commit.example.com',
                public_email: '',
                email: 'nils@example.com',
              },
            }
          : path === '/api/v4/projects/home%2Finfra%2Fmemory-core'
            ? {
                status: 200,
                body: { permissions: { project_access: null, group_access: { access_level: 30 } } },
              }
            : { status: 404 },
      );

      const user = yield* identify('gitlab', `${gitlab.server}/home/infra/memory-core.git`);

      expect(user).toEqual({
        id: 7,
        login: 'nils',
        name: 'Nils',
        email: 'nils@commit.example.com',
      });
      expect(gitlab.seen[0]?.headers['private-token']).toBe(TOKEN);
    }),
  );

  it.effect('refuses a Reporter, who may not push', () =>
    Effect.gen(function* () {
      const gitlab = yield* fakeHost((path) =>
        path === '/api/v4/user'
          ? { status: 200, body: { username: 'r' } }
          : { status: 200, body: { permissions: { project_access: { access_level: 20 } } } },
      );

      expect(yield* refusal(identify('gitlab', `${gitlab.server}/g/p`))).toBe(
        'GitLab refused the token: it has no write access to g/p. Give it write_repository and the role Developer or higher.',
      );
    }),
  );
});

describe('every adapter', () => {
  it.effect('says when the host cannot be reached', () =>
    Effect.gen(function* () {
      const reason = yield* refusal(identify('gitlab', 'http://127.0.0.1:9/g/p'));

      expect(reason).toBe('GitLab cannot be reached at http://127.0.0.1:9.');
    }),
  );
});
