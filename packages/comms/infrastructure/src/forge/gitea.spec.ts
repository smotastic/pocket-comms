import { describe, expect, it } from '@effect/vitest';
import {
  ForgeNotReachableError,
  ForgeUnavailableError,
  IssueNotFoundError,
  PullRequestNotFoundError,
} from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { makeGitea, type GiteaConnection } from './gitea.js';

// The fixtures have the shape of the local Gitea's API document (version 28.2.0), anonymised:
// two issues and a pull request, and a closed issue.
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, '..', 'testing', 'fixtures', name), 'utf8'));
const listed = fixture('gitea-issues.json') as ReadonlyArray<Record<string, unknown>>;
const closed = fixture('gitea-issue-closed.json');
const pull = fixture('gitea-pull-request.json') as Record<string, unknown>;
const pullFiles = fixture('gitea-pull-files.json') as ReadonlyArray<Record<string, unknown>>;
const pullDiff = readFileSync(
  join(import.meta.dirname, '..', 'testing', 'fixtures', 'gitea-pull-request.diff'),
  'utf8',
);

const TOKEN = 'secret-token-0123456789';

interface Seen {
  readonly method: string | undefined;
  readonly url: string | undefined;
  readonly authorization: string | undefined;
  /** Only for a request with a body. */
  readonly contentType?: string | undefined;
  readonly body?: string;
}

type Route = (
  url: URL,
  method: string | undefined,
) => {
  readonly status: number;
  readonly body: unknown;
  readonly location?: string;
};

// A fake Gitea on a free local port; it answers through `route` and records every request.
const fakeGitea = (route: Route) =>
  Effect.acquireRelease(
    Effect.callback<{ readonly url: string; readonly seen: Array<Seen>; close: () => void }>(
      (resume) => {
        const seen: Array<Seen> = [];
        const server = createServer((request: IncomingMessage, response: ServerResponse) => {
          const chunks: Array<Buffer> = [];
          request.on('data', (chunk: Buffer) => chunks.push(chunk));
          request.on('end', () => {
            const sent = Buffer.concat(chunks).toString('utf8');
            seen.push({
              method: request.method,
              url: request.url,
              authorization: request.headers.authorization,
              ...(sent === '' ? {} : { contentType: request.headers['content-type'], body: sent }),
            });
            const { status, body, location } = route(
              new URL(request.url ?? '/', 'http://gitea.test'),
              request.method,
            );
            response.writeHead(status, {
              'content-type': 'application/json',
              ...(location === undefined ? {} : { location }),
            });
            response.end(typeof body === 'string' ? body : JSON.stringify(body));
          });
        });
        server.listen(0, '127.0.0.1', () => {
          const { port } = server.address() as AddressInfo;
          resume(
            Effect.succeed({
              url: `http://127.0.0.1:${port}`,
              seen,
              close: () => void server.close(),
            }),
          );
        });
      },
    ),
    (gitea) => Effect.sync(() => gitea.close()),
  );

const repository = { forge: 'gitea', host: 'gitea', owner: 'owner', name: 'app' } as const;

// The REST logic over a connection that sends each request to the fake Gitea itself; how tea
// carries a request is in tea.spec.ts.
const fetchConnection = (base: string, token: string | null): GiteaConnection => {
  const send = (method: string, path: string, body: BodyInit | undefined, json: boolean) =>
    Effect.promise(() =>
      fetch(`${base}/api/v1${path}`, {
        method,
        redirect: 'manual',
        headers: {
          accept: 'application/json',
          ...(token === null ? {} : { authorization: `token ${token}` }),
          ...(json && body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body === undefined ? {} : { body }),
      }),
    );
  return {
    base,
    request: (method, path, body) =>
      send(method, path, body === undefined ? undefined : JSON.stringify(body), true),
    upload: (path, form) => send('POST', path, form, false),
    download: (path) =>
      Effect.promise(() =>
        fetch(`${base}${path}`, {
          redirect: 'manual',
          headers: token === null ? {} : { authorization: `token ${token}` },
        }),
      ),
  };
};

const withGitea = <A, E>(
  url: string,
  use: (gitea: ReturnType<typeof makeGitea>) => Effect.Effect<A, E>,
  token: string | null = TOKEN,
) =>
  use(
    makeGitea({
      connect: (host) =>
        host === 'gitea'
          ? Effect.succeed(fetchConnection(url, token))
          : Effect.fail(new ForgeNotReachableError({ reason: `tea has no login for ${host}.` })),
    }),
  );

const issueRoute =
  (pages: ReadonlyArray<unknown>): Route =>
  (url) => {
    if (url.pathname === '/api/v1/repos/owner/app/issues') {
      return { status: 200, body: pages[Number(url.searchParams.get('page')) - 1] ?? [] };
    }
    if (url.pathname === '/api/v1/repos/owner/app/issues/6') return { status: 200, body: closed };
    if (url.pathname === '/api/v1/repos/owner/app/issues/5') {
      return { status: 200, body: listed[0] };
    }
    return { status: 404, body: { message: 'The target couldn’t be found.' } };
  };

describe('the Gitea adapter', () => {
  it.live('reads the open issues with GET and the token, and decodes them', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea(issueRoute([listed]));

      const issues = yield* withGitea(gitea.url, (outbound) => outbound.openIssues(repository));

      expect(issues).toEqual([
        {
          number: 5,
          title: 'feat: dark mode',
          body: '## Idea\r\n\r\nA dark theme for the settings.',
          labels: [],
          updatedAt: Date.parse('2026-10-31T18:00:00+01:00'),
          url: 'http://localhost:3000/owner/app/issues/5',
          state: 'open',
          pull: false,
        },
        expect.objectContaining({ number: 4, pull: true }),
        expect.objectContaining({ number: 3, labels: ['bug', 'ui'], body: '' }),
      ]);
      expect(gitea.seen).toEqual([
        {
          method: 'GET',
          url: '/api/v1/repos/owner/app/issues?state=open&type=issues&limit=50&page=1',
          authorization: `token ${TOKEN}`,
        },
      ]);
    }).pipe(Effect.scoped),
  );

  it.live('reads every page until a short one, and stops at 500 issues', () =>
    Effect.gen(function* () {
      const page = (from: number, count: number) =>
        Array.from({ length: count }, (_, index) => ({ ...listed[0], number: from + index }));
      const pages = Array.from({ length: 12 }, (_, index) => page(index * 50 + 1, 50));
      const two = yield* fakeGitea(issueRoute([page(1, 50), page(51, 3)]));
      const many = yield* fakeGitea(issueRoute(pages));

      const short = yield* withGitea(two.url, (outbound) => outbound.openIssues(repository));
      const capped = yield* withGitea(many.url, (outbound) => outbound.openIssues(repository));

      expect(short).toHaveLength(53);
      expect(two.seen).toHaveLength(2);
      expect(capped).toHaveLength(500);
      expect(many.seen).toHaveLength(10);
      expect(many.seen.every((request) => request.method === 'GET')).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.live('reads one issue, and names a missing one', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea(issueRoute([]));

      const found = yield* withGitea(gitea.url, (outbound) => outbound.issue(repository, 6));
      const missing = yield* withGitea(gitea.url, (outbound) =>
        outbound.issue(repository, 9).pipe(Effect.flip),
      );

      expect(found).toEqual(expect.objectContaining({ number: 6, state: 'closed', pull: false }));
      expect(missing).toEqual(new IssueNotFoundError({ number: 9 }));
      expect(gitea.seen.map((request) => request.url)).toEqual([
        '/api/v1/repos/owner/app/issues/6',
        '/api/v1/repos/owner/app/issues/9',
      ]);
    }).pipe(Effect.scoped),
  );

  it.live('closes an issue with one PATCH that sets only its state', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea((url, method) =>
        url.pathname === '/api/v1/repos/owner/app/issues/5' && method === 'PATCH'
          ? { status: 201, body: { ...listed[0], state: 'closed' } }
          : { status: 404, body: { message: 'not found' } },
      );

      yield* withGitea(gitea.url, (outbound) => outbound.closeIssue(repository, 5));

      expect(gitea.seen).toEqual([
        {
          method: 'PATCH',
          url: '/api/v1/repos/owner/app/issues/5',
          authorization: `token ${TOKEN}`,
          contentType: 'application/json',
          body: '{"state":"closed"}',
        },
      ]);
    }).pipe(Effect.scoped),
  );

  it.live('names a missing issue when closing, and passes on a refused token', () =>
    Effect.gen(function* () {
      const missing = yield* fakeGitea(() => ({ status: 404, body: { message: 'not found' } }));
      const readOnly = yield* fakeGitea(() => ({ status: 403, body: { message: 'forbidden' } }));

      const notFound = yield* withGitea(missing.url, (outbound) =>
        outbound.closeIssue(repository, 9).pipe(Effect.flip),
      );
      const refused = yield* withGitea(readOnly.url, (outbound) =>
        outbound.closeIssue(repository, 5).pipe(Effect.flip),
      );

      expect(notFound).toEqual(new IssueNotFoundError({ number: 9 }));
      expect(refused).toEqual(
        new ForgeUnavailableError({ reason: "Gitea refused tea's login (403)." }),
      );
      expect(JSON.stringify(refused)).not.toContain(TOKEN);
    }).pipe(Effect.scoped),
  );

  it.live('updates an issue with one PATCH that carries only its title and body', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea((url, method) =>
        url.pathname === '/api/v1/repos/owner/app/issues/5' && method === 'PATCH'
          ? { status: 201, body: { ...listed[0], title: 'Dark mode toggle' } }
          : { status: 404, body: { message: 'not found' } },
      );

      yield* withGitea(gitea.url, (outbound) =>
        outbound.updateIssue(repository, 5, { title: 'Dark mode toggle', body: 'A toggle.' }),
      );

      expect(gitea.seen).toEqual([
        {
          method: 'PATCH',
          url: '/api/v1/repos/owner/app/issues/5',
          authorization: `token ${TOKEN}`,
          contentType: 'application/json',
          body: '{"title":"Dark mode toggle","body":"A toggle."}',
        },
      ]);
    }).pipe(Effect.scoped),
  );

  it.live('names a missing issue when updating, and passes on a refused token', () =>
    Effect.gen(function* () {
      const missing = yield* fakeGitea(() => ({ status: 404, body: { message: 'not found' } }));
      const readOnly = yield* fakeGitea(() => ({ status: 403, body: { message: 'forbidden' } }));
      const text = { title: 'X', body: '' };

      const notFound = yield* withGitea(missing.url, (outbound) =>
        outbound.updateIssue(repository, 9, text).pipe(Effect.flip),
      );
      const refused = yield* withGitea(readOnly.url, (outbound) =>
        outbound.updateIssue(repository, 5, text).pipe(Effect.flip),
      );

      expect(notFound).toEqual(new IssueNotFoundError({ number: 9 }));
      expect(refused).toEqual(
        new ForgeUnavailableError({ reason: "Gitea refused tea's login (403)." }),
      );
    }).pipe(Effect.scoped),
  );

  it.live('attaches a image to an issue with one multipart POST and answers its link', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea((url, method) =>
        url.pathname === '/api/v1/repos/owner/app/issues/5/assets' && method === 'POST'
          ? {
              status: 201,
              body: {
                id: 3,
                name: 'image-2.png',
                uuid: 'u-1',
                browser_download_url: 'http://gitea.test/attachments/u-1',
              },
            }
          : { status: 404, body: { message: 'not found' } },
      );

      const url = yield* withGitea(gitea.url, (outbound) =>
        outbound.attachImage(repository, 5, {
          name: 'image-2.png',
          kind: 'png',
          bytes: new TextEncoder().encode('PNGBYTES'),
        }),
      );

      expect(url).toBe('http://gitea.test/attachments/u-1');
      expect(gitea.seen).toHaveLength(1);
      const [seen] = gitea.seen;
      expect(seen?.method).toBe('POST');
      expect(seen?.url).toBe('/api/v1/repos/owner/app/issues/5/assets');
      expect(seen?.authorization).toBe(`token ${TOKEN}`);
      expect(seen?.contentType).toMatch(/^multipart\/form-data; boundary=/u);
      expect(seen?.body).toContain('name="attachment"; filename="image-2.png"');
      expect(seen?.body).toContain('Content-Type: image/png');
      expect(seen?.body).toContain('PNGBYTES');
    }).pipe(Effect.scoped),
  );

  it.live("names a missing issue when attaching, and gives Gitea's reason for a refusal", () =>
    Effect.gen(function* () {
      const missing = yield* fakeGitea(() => ({ status: 404, body: { message: 'not found' } }));
      const refusing = yield* fakeGitea(() => ({
        status: 422,
        body: { message: 'image/png is not allowed' },
      }));
      const silent = yield* fakeGitea(() => ({ status: 413, body: '' }));
      const image = { name: 'image-1.jpg', kind: 'jpeg' as const, bytes: new Uint8Array(3) };

      const notFound = yield* withGitea(missing.url, (outbound) =>
        outbound.attachImage(repository, 9, image).pipe(Effect.flip),
      );
      const refused = yield* withGitea(refusing.url, (outbound) =>
        outbound.attachImage(repository, 5, image).pipe(Effect.flip),
      );
      const tooLarge = yield* withGitea(silent.url, (outbound) =>
        outbound.attachImage(repository, 5, image).pipe(Effect.flip),
      );

      expect(notFound).toEqual(new IssueNotFoundError({ number: 9 }));
      expect(refused).toEqual(
        new ForgeUnavailableError({
          reason: 'Gitea refused image-1.jpg (422): image/png is not allowed',
        }),
      );
      expect(tooLarge).toEqual(
        new ForgeUnavailableError({ reason: 'Gitea refused image-1.jpg (413).' }),
      );
    }).pipe(Effect.scoped),
  );

  it.live('creates an issue with one POST that carries only its title and body', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea((url, method) =>
        url.pathname === '/api/v1/repos/owner/app/issues' && method === 'POST'
          ? {
              status: 201,
              body: { ...listed[0], number: 12, html_url: 'http://gitea.test/owner/app/issues/12' },
            }
          : { status: 404, body: { message: 'not found' } },
      );

      const created = yield* withGitea(gitea.url, (outbound) =>
        outbound.createIssue(repository, { title: 'Dark mode', body: 'A toggle.' }),
      );

      expect(created).toEqual({ number: 12, url: 'http://gitea.test/owner/app/issues/12' });
      expect(gitea.seen).toEqual([
        {
          method: 'POST',
          url: '/api/v1/repos/owner/app/issues',
          authorization: `token ${TOKEN}`,
          contentType: 'application/json',
          body: '{"title":"Dark mode","body":"A toggle."}',
        },
      ]);
    }).pipe(Effect.scoped),
  );

  it.live('reports a refused or missing repository when creating an issue', () =>
    Effect.gen(function* () {
      const missing = yield* fakeGitea(() => ({ status: 404, body: { message: 'not found' } }));
      const invalid = yield* fakeGitea(() => ({ status: 422, body: { message: 'invalid' } }));

      const errors = yield* Effect.all([
        withGitea(missing.url, (outbound) =>
          outbound.createIssue(repository, { title: 'X', body: '' }).pipe(Effect.flip),
        ),
        withGitea(invalid.url, (outbound) =>
          outbound.createIssue(repository, { title: 'X', body: '' }).pipe(Effect.flip),
        ),
      ]);

      expect(errors).toEqual([
        new ForgeUnavailableError({
          reason: "Gitea has no repository owner/app, or tea's login cannot write to it.",
        }),
        new ForgeUnavailableError({ reason: 'Gitea answered 422.' }),
      ]);
    }).pipe(Effect.scoped),
  );

  const labelRoute =
    (pages: ReadonlyArray<ReadonlyArray<{ id: number; name: string }>>, add = 200): Route =>
    (url, method) => {
      if (url.pathname === '/api/v1/repos/owner/app/labels' && method === 'GET') {
        return { status: 200, body: pages[Number(url.searchParams.get('page')) - 1] ?? [] };
      }
      if (url.pathname === '/api/v1/repos/owner/app/labels' && method === 'POST') {
        return { status: 201, body: { id: 9, name: 'status/in-progress', color: 'e3b341' } };
      }
      if (url.pathname === '/api/v1/repos/owner/app/issues/5/labels' && method === 'POST') {
        return { status: add, body: [] };
      }
      return { status: 404, body: { message: 'not found' } };
    };

  it.live('marks an issue in progress with the label the repository has, in any case', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea(
        labelRoute([
          [
            { id: 1, name: 'bug' },
            { id: 4, name: 'Status/In-Progress' },
          ],
        ]),
      );

      yield* withGitea(gitea.url, (outbound) => outbound.markInProgress(repository, 5));

      expect(gitea.seen).toEqual([
        {
          method: 'GET',
          url: '/api/v1/repos/owner/app/labels?limit=50&page=1',
          authorization: `token ${TOKEN}`,
        },
        {
          method: 'POST',
          url: '/api/v1/repos/owner/app/issues/5/labels',
          authorization: `token ${TOKEN}`,
          contentType: 'application/json',
          body: '{"labels":[4]}',
        },
      ]);
    }).pipe(Effect.scoped),
  );

  it.live('creates the in-progress label when the repository has none, then adds it', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea(labelRoute([[{ id: 1, name: 'bug' }]]));

      yield* withGitea(gitea.url, (outbound) => outbound.markInProgress(repository, 5));

      expect(gitea.seen.map(({ method, url, body }) => [method, url, body])).toEqual([
        ['GET', '/api/v1/repos/owner/app/labels?limit=50&page=1', undefined],
        [
          'POST',
          '/api/v1/repos/owner/app/labels',
          '{"name":"status/in-progress","color":"#e3b341","description":"Being worked on (set by pocket-comms)","exclusive":true}',
        ],
        ['POST', '/api/v1/repos/owner/app/issues/5/labels', '{"labels":[9]}'],
      ]);
    }).pipe(Effect.scoped),
  );

  it.live('looks for the label on every page of labels', () =>
    Effect.gen(function* () {
      const first = Array.from({ length: 50 }, (_, index) => ({
        id: index + 100,
        name: `l${index}`,
      }));
      const gitea = yield* fakeGitea(labelRoute([first, [{ id: 77, name: 'status/in-progress' }]]));

      yield* withGitea(gitea.url, (outbound) => outbound.markInProgress(repository, 5));

      expect(gitea.seen.map(({ method, url, body }) => [method, url, body])).toEqual([
        ['GET', '/api/v1/repos/owner/app/labels?limit=50&page=1', undefined],
        ['GET', '/api/v1/repos/owner/app/labels?limit=50&page=2', undefined],
        ['POST', '/api/v1/repos/owner/app/issues/5/labels', '{"labels":[77]}'],
      ]);
    }).pipe(Effect.scoped),
  );

  it.live('adds nothing when Gitea refuses to create the label', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea((url, method) =>
        method === 'GET' && url.pathname === '/api/v1/repos/owner/app/labels'
          ? { status: 200, body: [] }
          : { status: 403, body: { message: 'forbidden' } },
      );

      const refused = yield* withGitea(gitea.url, (outbound) =>
        outbound.markInProgress(repository, 5).pipe(Effect.flip),
      );

      expect(refused).toEqual(
        new ForgeUnavailableError({ reason: "Gitea refused tea's login (403)." }),
      );
      expect(gitea.seen.map(({ method, url }) => `${method} ${url}`)).toEqual([
        'GET /api/v1/repos/owner/app/labels?limit=50&page=1',
        'POST /api/v1/repos/owner/app/labels',
      ]);
    }).pipe(Effect.scoped),
  );

  it.live('names a missing issue when marking, and passes on a refused token', () =>
    Effect.gen(function* () {
      const label = [{ id: 4, name: 'status/in-progress' }];
      const missing = yield* fakeGitea(labelRoute([label], 404));
      const readOnly = yield* fakeGitea(labelRoute([label], 403));

      const notFound = yield* withGitea(missing.url, (outbound) =>
        outbound.markInProgress(repository, 5).pipe(Effect.flip),
      );
      const refused = yield* withGitea(readOnly.url, (outbound) =>
        outbound.markInProgress(repository, 5).pipe(Effect.flip),
      );

      expect(notFound).toEqual(new IssueNotFoundError({ number: 5 }));
      expect(refused).toEqual(
        new ForgeUnavailableError({ reason: "Gitea refused tea's login (403)." }),
      );
      expect(JSON.stringify(refused)).not.toContain(TOKEN);
    }).pipe(Effect.scoped),
  );

  it.live('sends nothing to a host tea has no login for', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea(issueRoute([listed]));
      const elsewhere = { ...repository, host: 'elsewhere' };

      const errors = yield* withGitea(gitea.url, (outbound) =>
        Effect.all([
          outbound.openIssues(elsewhere).pipe(Effect.flip),
          outbound.issue(elsewhere, 5).pipe(Effect.flip),
          outbound.closeIssue(elsewhere, 5).pipe(Effect.flip),
          outbound.createIssue(elsewhere, { title: 'X', body: '' }).pipe(Effect.flip),
          outbound.markInProgress(elsewhere, 5).pipe(Effect.flip),
          outbound.updateIssue(elsewhere, 5, { title: 'X', body: '' }).pipe(Effect.flip),
        ]),
      );

      const refused = new ForgeNotReachableError({ reason: 'tea has no login for elsewhere.' });
      expect(errors).toEqual([refused, refused, refused, refused, refused, refused]);
      expect(gitea.seen).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.live.each<readonly [number, unknown, string]>([
    [401, { message: 'token is required' }, "Gitea refused tea's login (401)."],
    [403, { message: 'forbidden' }, "Gitea refused tea's login (403)."],
    [
      404,
      { message: 'not found' },
      "Gitea has no repository owner/app, or tea's login cannot read it.",
    ],
    [500, 'oops', 'Gitea answered 500.'],
    [200, '<html>', 'Gitea answered in an unknown shape.'],
    [200, [{ number: 'x' }], 'Gitea answered in an unknown shape.'],
  ])('reports %s as unavailable with a reason', ([status, body, reason]) =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea(() => ({ status, body }));

      const error = yield* withGitea(gitea.url, (outbound) =>
        outbound.openIssues(repository).pipe(Effect.flip),
      );

      expect(error).toEqual(new ForgeUnavailableError({ reason }));
    }).pipe(Effect.scoped),
  );

  it.live('takes a redirect for no answer, and follows none', () =>
    Effect.gen(function* () {
      const elsewhere = yield* fakeGitea(issueRoute([listed]));
      const redirecting = yield* fakeGitea((url) => ({
        status: 302,
        body: '',
        location: `${elsewhere.url}${url.pathname}${url.search}`,
      }));

      const errors = yield* withGitea(redirecting.url, (outbound) =>
        Effect.all([
          outbound.openIssues(repository).pipe(Effect.flip),
          outbound.closeIssue(repository, 5).pipe(Effect.flip),
        ]),
      );

      const redirected = new ForgeUnavailableError({ reason: 'Gitea answered 302.' });
      expect(errors).toEqual([redirected, redirected]);
      expect(elsewhere.seen).toEqual([]);
    }).pipe(Effect.scoped),
  );

  const pullRoute =
    (diff: string = pullDiff, merged = false, files = pullFiles): Route =>
    (url) => {
      if (url.pathname === '/api/v1/repos/owner/app/pulls/7') {
        return {
          status: 200,
          body: merged
            ? { ...pull, state: 'closed', merged: true, merge_commit_sha: 'abc123' }
            : pull,
        };
      }
      if (url.pathname === '/api/v1/repos/owner/app/pulls/7.diff')
        return { status: 200, body: diff };
      if (url.pathname === '/api/v1/repos/owner/app/pulls/7/files') {
        const page = Number(url.searchParams.get('page'));
        const limit = Number(url.searchParams.get('limit'));
        return { status: 200, body: files.slice((page - 1) * limit, page * limit) };
      }
      return { status: 404, body: { message: 'The target couldn’t be found.' } };
    };
  const pr = { ...repository, number: 7 };

  it.live('reads a pull request with GET, and says merged for a merged one', () =>
    Effect.gen(function* () {
      const open = yield* fakeGitea(pullRoute());
      const merged = yield* fakeGitea(pullRoute(pullDiff, true));

      const found = yield* withGitea(open.url, (outbound) => outbound.pullRequest(pr));
      const done = yield* withGitea(merged.url, (outbound) => outbound.pullRequest(pr));
      const missing = yield* withGitea(open.url, (outbound) =>
        outbound.pullRequest({ ...pr, number: 8 }).pipe(Effect.flip),
      );

      expect(found).toEqual({
        title: 'feat: dark mode',
        state: 'open',
        url: 'http://localhost:3000/owner/app/pulls/7',
      });
      expect(done.state).toBe('merged');
      // Spec 046: the merge commit of a merged pull request.
      expect(done.mergeCommit).toBe('abc123');
      const empty = yield* fakeGitea(() => ({
        status: 200,
        body: { ...pull, state: 'closed', merged: true, merge_commit_sha: '' },
      }));
      const blank = yield* withGitea(empty.url, (outbound) => outbound.pullRequest(pr));
      expect(blank.mergeCommit).toBeUndefined();
      expect(missing).toEqual(
        new PullRequestNotFoundError({ owner: 'owner', name: 'app', number: 8 }),
      );
      expect(open.seen).toEqual([
        { method: 'GET', url: '/api/v1/repos/owner/app/pulls/7', authorization: `token ${TOKEN}` },
        { method: 'GET', url: '/api/v1/repos/owner/app/pulls/8', authorization: `token ${TOKEN}` },
      ]);
    }).pipe(Effect.scoped),
  );

  it.live('reads the diff of a pull request, and none over the limit', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea(pullRoute('x'.repeat(5000)));
      const small = yield* fakeGitea(pullRoute());

      const diff = yield* withGitea(small.url, (outbound) => outbound.pullRequestDiff(pr, 4096));
      const over = yield* withGitea(gitea.url, (outbound) => outbound.pullRequestDiff(pr, 4096));
      const missing = yield* withGitea(small.url, (outbound) =>
        outbound.pullRequestDiff({ ...pr, number: 8 }, 4096).pipe(Effect.flip),
      );

      expect(diff).toEqual(Option.some(pullDiff));
      expect(over).toEqual(Option.none());
      expect(missing._tag).toBe('PullRequestNotFoundError');
      expect(small.seen[0]).toEqual({
        method: 'GET',
        url: '/api/v1/repos/owner/app/pulls/7.diff',
        authorization: `token ${TOKEN}`,
      });
    }).pipe(Effect.scoped),
  );

  it.live('reads the changed files of every page, with their kinds and counts', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea(pullRoute());

      const files = yield* withGitea(gitea.url, (outbound) => outbound.pullRequestFiles(pr));

      expect(files).toEqual([
        {
          path: 'src/theme.ts',
          kind: 'modified',
          additions: 2,
          deletions: 1,
          shown: { kind: 'too-large' },
        },
        {
          path: 'src/palette.ts',
          previousPath: 'src/colors.ts',
          kind: 'renamed',
          additions: 0,
          deletions: 0,
          shown: { kind: 'too-large' },
        },
        {
          path: 'docs/dark.png',
          kind: 'added',
          additions: 0,
          deletions: 0,
          shown: { kind: 'too-large' },
        },
        {
          path: 'old.txt',
          kind: 'deleted',
          additions: 0,
          deletions: 4,
          shown: { kind: 'too-large' },
        },
      ]);
      expect(gitea.seen.map((request) => [request.method, request.url])).toEqual([
        ['GET', '/api/v1/repos/owner/app/pulls/7/files?limit=50&page=1'],
      ]);
    }).pipe(Effect.scoped),
  );

  it.live('reads the changed files until a short page', () =>
    Effect.gen(function* () {
      const many = Array.from({ length: 60 }, (_, index) => ({
        ...pullFiles[0],
        filename: `f${index}.ts`,
      }));
      const gitea = yield* fakeGitea(pullRoute(pullDiff, false, many));

      const files = yield* withGitea(gitea.url, (outbound) => outbound.pullRequestFiles(pr));

      expect(files).toHaveLength(60);
      expect(gitea.seen.map((request) => request.url)).toEqual([
        '/api/v1/repos/owner/app/pulls/7/files?limit=50&page=1',
        '/api/v1/repos/owner/app/pulls/7/files?limit=50&page=2',
      ]);
    }).pipe(Effect.scoped),
  );

  it.live('gives up on a diff that stalls half way, and says so', () =>
    Effect.gen(function* () {
      const stalled = yield* Effect.acquireRelease(
        Effect.callback<{ readonly url: string; close: () => void }>((resume) => {
          const server = createServer((_request, response) => {
            response.writeHead(200, { 'content-type': 'text/plain' });
            // Headers and the start of the body, then nothing more.
            response.write('diff --git a/a b/a\n');
          });
          server.listen(0, '127.0.0.1', () => {
            const { port } = server.address() as AddressInfo;
            resume(
              Effect.succeed({
                url: `http://127.0.0.1:${port}`,
                close: () => {
                  server.closeAllConnections();
                  server.close();
                },
              }),
            );
          });
        }),
        (server) => Effect.sync(() => server.close()),
      );

      const error = yield* makeGitea({
        connect: () => Effect.succeed(fetchConnection(stalled.url, TOKEN)),
        diffTimeout: '200 millis',
      })
        .pullRequestDiff({ ...repository, number: 7 }, 4096)
        .pipe(Effect.flip);

      expect(error).toEqual(
        new ForgeUnavailableError({ reason: 'Gitea did not send the whole diff in time.' }),
      );
    }).pipe(Effect.scoped),
  );
});

describe('the Gitea adapter, the reads of preflight (spec 034)', () => {
  const route: Route = (url) => {
    switch (url.pathname) {
      case '/api/v1/repos/owner/app':
        return {
          status: 200,
          body: { default_branch: 'master', name: 'app', description: ' A planet app ' },
        };
      case '/api/v1/repos/owner/bare':
        return { status: 200, body: { default_branch: 'master', name: 'bare', description: '' } };
      case '/api/v1/repos/owner/app/raw/package.json':
        return url.searchParams.get('ref') === 'master'
          ? { status: 200, body: '{"scripts":{"verify":"pocket-ci verify"}}' }
          : { status: 404, body: { message: 'Not found' } };
      case '/api/v1/repos/owner/app/contents/.github/workflows':
        return {
          status: 200,
          body: [
            { name: 'ci.yml', type: 'file' },
            { name: 'lib', type: 'dir' },
          ],
        };
      case '/api/v1/repos/owner/app/contents/AGENTS.md':
        return { status: 200, body: { name: 'AGENTS.md', type: 'file' } };
      case '/api/v1/repos/owner/app/commits/c-green/status':
        return { status: 200, body: { state: 'success', total_count: 2 } };
      case '/api/v1/repos/owner/app/commits/c-red/status':
        return { status: 200, body: { state: 'error', total_count: 2 } };
      case '/api/v1/repos/owner/app/commits/c-red-run/status':
        return {
          status: 200,
          body: {
            state: 'failure',
            total_count: 2,
            statuses: [
              { status: 'success', target_url: 'http://gitea/owner/app/actions/runs/1688' },
              { status: 'failure', target_url: '' },
              { status: null, target_url: null },
              { status: 'failure', target_url: '/owner/app/actions/runs/1689/jobs/4917' },
            ],
          },
        };
      case '/api/v1/repos/owner/app/commits/c-new/status':
        return { status: 200, body: { state: '', total_count: 0 } };
      case '/api/v1/repos/owner/app/commits/c-going/status':
        return { status: 200, body: { state: 'pending', total_count: 1 } };
      case '/api/v1/repos/owner/app/tags/app-v1.0.0':
        return { status: 200, body: { name: 'app-v1.0.0', commit: { sha: 'c-tagged' } } };
      case '/api/v1/repos/owner/app/tags/app-v1.1.0':
        return { status: 200, body: { name: 'app-v1.1.0', commit: { sha: 'c-quiet' } } };
      case '/api/v1/repos/owner/app/tags/app-v3.0.0':
        return { status: 502, body: { message: 'Bad gateway' } };
      case '/api/v1/repos/owner/app/actions/runs':
        if (url.searchParams.get('head_sha') === 'c-quiet') {
          return { status: 200, body: { total_count: 0, workflow_runs: null } };
        }
        if (url.searchParams.get('head_sha') === 'c-tagged') {
          return {
            status: 200,
            body: {
              total_count: 2,
              workflow_runs: [
                {
                  id: 9,
                  path: 'release.yml@refs/tags/app-v1.0.0',
                  status: 'completed',
                  conclusion: 'failure',
                  head_branch: null,
                },
                { id: 8, path: 'ci.yml@refs/heads/master', status: 'completed' },
              ],
            },
          };
        }
        return {
          status: 200,
          body: {
            total_count: 2,
            workflow_runs: [
              { id: 2, status: 'in_progress', conclusion: '', head_branch: 'master' },
              { id: 1, status: 'completed', conclusion: 'success', head_branch: 'master' },
              {
                id: 0,
                path: 'release.yml@refs/tags/app-v1.1.0',
                status: 'completed',
                conclusion: 'failure',
                head_branch: null,
              },
            ],
          },
        };
      default:
        return { status: 404, body: { message: 'Not found' } };
    }
  };

  it.effect("reads a repository's description, and none when it is empty or unreadable", () =>
    Effect.gen(function* () {
      const { url } = yield* fakeGitea(route);
      yield* withGitea(url, (gitea) =>
        Effect.gen(function* () {
          expect(yield* gitea.repositoryDescription(repository)).toEqual(
            Option.some('A planet app'),
          );
          expect(yield* gitea.repositoryDescription({ ...repository, name: 'bare' })).toEqual(
            Option.none(),
          );
          expect(yield* gitea.repositoryDescription({ ...repository, name: 'gone' })).toEqual(
            Option.none(),
          );
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("names a repository's default branch, and none for a repository it cannot read", () =>
    Effect.gen(function* () {
      const { url } = yield* fakeGitea(route);
      yield* withGitea(url, (gitea) =>
        Effect.gen(function* () {
          expect(yield* gitea.defaultBranch(repository)).toEqual(Option.some('master'));
          expect(yield* gitea.defaultBranch({ ...repository, name: 'gone' })).toEqual(
            Option.none(),
          );
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("reads a file's text on a branch, and none for a missing one", () =>
    Effect.gen(function* () {
      const { url, seen } = yield* fakeGitea(route);
      yield* withGitea(url, (gitea) =>
        Effect.gen(function* () {
          expect(yield* gitea.fileText(repository, 'master', 'package.json')).toEqual(
            Option.some('{"scripts":{"verify":"pocket-ci verify"}}'),
          );
          expect(yield* gitea.fileText(repository, 'master', 'README.md')).toEqual(Option.none());
        }),
      );
      expect(seen[0]?.url).toBe('/api/v1/repos/owner/app/raw/package.json?ref=master');
      expect(seen[0]?.authorization).toBe(`token ${TOKEN}`);
    }).pipe(Effect.scoped),
  );

  it.effect("names a folder's files and folders, a file alone, and nothing for a missing one", () =>
    Effect.gen(function* () {
      const { url } = yield* fakeGitea(route);
      yield* withGitea(url, (gitea) =>
        Effect.gen(function* () {
          expect(yield* gitea.entryNames(repository, 'master', '.github/workflows')).toEqual([
            'ci.yml',
            'lib',
          ]);
          expect(yield* gitea.entryNames(repository, 'master', 'AGENTS.md')).toEqual(['AGENTS.md']);
          expect(yield* gitea.entryNames(repository, 'master', '.gitea/workflows')).toEqual([]);
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect('lists the push runs of a branch, newest first, and none without the runs API', () =>
    Effect.gen(function* () {
      const { url, seen } = yield* fakeGitea(route);
      yield* withGitea(url, (gitea) =>
        Effect.gen(function* () {
          expect(yield* gitea.pushRuns(repository, 'master')).toEqual(
            Option.some([
              { status: 'in_progress', conclusion: '' },
              { status: 'completed', conclusion: 'success' },
              { status: 'completed', conclusion: 'failure' },
            ]),
          );
          expect(yield* gitea.pushRuns({ ...repository, name: 'gone' }, 'master')).toEqual(
            Option.none(),
          );
        }),
      );
      expect(seen[0]?.url).toBe(
        '/api/v1/repos/owner/app/actions/runs?branch=master&event=push&limit=20',
      );
    }).pipe(Effect.scoped),
  );

  it.effect("finds the run a tag started among its commit's runs, not the newest (issue 142)", () =>
    Effect.gen(function* () {
      const { url, seen } = yield* fakeGitea(route);
      yield* withGitea(url, (gitea) =>
        Effect.gen(function* () {
          expect(yield* gitea.tagRun(repository, 'release.yml', 'app-v1.0.0')).toEqual(
            Option.some({ status: 'completed', conclusion: 'failure' }),
          );
          // Its commit has no run yet, though one of the newest runs names it.
          expect(yield* gitea.tagRun(repository, 'release.yml', 'app-v1.1.0')).toEqual(
            Option.none(),
          );
          expect(yield* gitea.tagRun(repository, 'release.yml', 'app-v2.0.0')).toEqual(
            Option.none(),
          );
          const failed = yield* gitea
            .tagRun(repository, 'release.yml', 'app-v3.0.0')
            .pipe(Effect.flip);
          expect(failed).toBeInstanceOf(ForgeUnavailableError);
        }),
      );
      expect(seen.slice(0, 2).map((request) => request.url)).toEqual([
        '/api/v1/repos/owner/app/tags/app-v1.0.0',
        '/api/v1/repos/owner/app/actions/runs?event=push&head_sha=c-tagged&limit=50',
      ]);
    }).pipe(Effect.scoped),
  );
  it.effect("reads a commit's combined CI state (spec 037)", () =>
    Effect.gen(function* () {
      const { url } = yield* fakeGitea(route);
      yield* withGitea(url, (gitea) =>
        Effect.gen(function* () {
          expect(yield* gitea.commitStatus(repository, 'c-green')).toEqual(
            Option.some({ state: 'success' }),
          );
          expect(yield* gitea.commitStatus(repository, 'c-red')).toEqual(
            Option.some({ state: 'failure' }),
          );
          expect(yield* gitea.commitStatus(repository, 'c-new')).toEqual(
            Option.some({ state: 'pending' }),
          );
          expect(yield* gitea.commitStatus(repository, 'c-going')).toEqual(
            Option.some({ state: 'pending' }),
          );
          // The first failing status with a link is the failed run (spec 040).
          expect(yield* gitea.commitStatus(repository, 'c-red-run')).toEqual(
            Option.some({
              state: 'failure',
              failedRun: `${url}/owner/app/actions/runs/1689/jobs/4917`,
            }),
          );
          expect(yield* gitea.commitStatus({ ...repository, name: 'gone' }, 'c')).toEqual(
            Option.none(),
          );
        }),
      );
    }).pipe(Effect.scoped),
  );
});

describe('the releases of a Gitea repository (spec 071)', () => {
  const page = (from: number, count: number) =>
    Array.from({ length: count }, (_, index) => ({
      id: from + index,
      tag_name: `buddy-m5-v0.0.${from + index}`,
      draft: false,
      prerelease: false,
      assets: [{ id: 7, name: `pocket-buddy-m5-0.0.${from + index}.bin`, size: 12 }],
    }));

  it.live('lists every release with its assets, page by page', () =>
    Effect.gen(function* () {
      const pages: ReadonlyArray<unknown> = [
        [
          { tag_name: 'buddy-m5-v0.2.0', draft: true, prerelease: false, assets: null },
          { tag_name: 'buddy-m5-v0.1.2', draft: false, prerelease: true },
          ...page(3, 48),
        ],
        page(51, 2),
      ];
      const gitea = yield* fakeGitea((url) =>
        url.pathname === '/api/v1/repos/owner/app/releases'
          ? { status: 200, body: pages[Number(url.searchParams.get('page')) - 1] ?? [] }
          : { status: 404, body: {} },
      );

      const releases = yield* withGitea(gitea.url, (outbound) => outbound.releases(repository));

      expect(releases).toHaveLength(52);
      expect(releases.slice(0, 3)).toEqual([
        { tag: 'buddy-m5-v0.2.0', draft: true, prerelease: false, assets: [] },
        { tag: 'buddy-m5-v0.1.2', draft: false, prerelease: true, assets: [] },
        {
          tag: 'buddy-m5-v0.0.3',
          draft: false,
          prerelease: false,
          assets: [{ name: 'pocket-buddy-m5-0.0.3.bin', size: 12 }],
        },
      ]);
      expect(gitea.seen.map((request) => request.url)).toEqual([
        '/api/v1/repos/owner/app/releases?limit=50&page=1',
        '/api/v1/repos/owner/app/releases?limit=50&page=2',
        '/api/v1/repos/owner/app/releases?limit=50&page=3',
      ]);
    }).pipe(Effect.scoped),
  );

  it.live('says when Gitea has no such repository, refuses the login or answers nonsense', () =>
    Effect.gen(function* () {
      const answers: Record<string, { status: number; body: unknown }> = {
        gone: { status: 404, body: {} },
        refused: { status: 401, body: {} },
        broken: { status: 500, body: {} },
        odd: { status: 200, body: { releases: 'none' } },
      };
      const gitea = yield* fakeGitea(
        (url) => answers[url.pathname.split('/')[5] ?? ''] ?? { status: 404, body: {} },
      );

      for (const name of Object.keys(answers)) {
        const error = yield* withGitea(gitea.url, (outbound) =>
          outbound.releases({ ...repository, name }),
        ).pipe(Effect.flip);
        expect(error).toBeInstanceOf(ForgeUnavailableError);
      }
    }).pipe(Effect.scoped),
  );

  it.live("downloads a release asset from the repository's own download page", () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea((url) =>
        url.pathname === '/owner/app/releases/download/buddy-m5-v0.1.2/pocket-buddy-m5-0.1.2.bin'
          ? { status: 200, body: 'firmware-bytes' }
          : url.pathname.endsWith('/broken.bin')
            ? { status: 500, body: 'no' }
            : url.pathname.endsWith('/moved.bin')
              ? { status: 302, body: '', location: 'http://elsewhere.test/' }
              : { status: 404, body: 'Not found.' },
      );

      yield* withGitea(gitea.url, (outbound) =>
        Effect.gen(function* () {
          const asset = (name: string, maxBytes = 100) =>
            outbound.releaseAsset(repository, 'buddy-m5-v0.1.2', name, maxBytes);

          expect(yield* asset('pocket-buddy-m5-0.1.2.bin')).toEqual(
            Option.some(new Uint8Array(Buffer.from('firmware-bytes'))),
          );
          expect(yield* asset('pocket-buddy-m5-0.1.2.bin', 14)).toEqual(
            Option.some(new Uint8Array(Buffer.from('firmware-bytes'))),
          );
          // Longer than the caller takes.
          expect(yield* asset('pocket-buddy-m5-0.1.2.bin', 13)).toEqual(Option.none());
          expect(yield* asset('pocket-buddy-m5-9.9.9.bin')).toEqual(Option.none());
          expect(yield* asset('broken.bin').pipe(Effect.flip)).toBeInstanceOf(
            ForgeUnavailableError,
          );
          // An answer that is no asset, such as a redirect the connection did not follow.
          expect(yield* asset('moved.bin').pipe(Effect.flip)).toBeInstanceOf(ForgeUnavailableError);
        }),
      );
      expect(gitea.seen[0]).toEqual({
        method: 'GET',
        url: '/owner/app/releases/download/buddy-m5-v0.1.2/pocket-buddy-m5-0.1.2.bin',
        authorization: `token ${TOKEN}`,
      });
    }).pipe(Effect.scoped),
  );

  it.live('encodes each part of the download page, so no name leaves the repository', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea(() => ({ status: 404, body: '' }));

      yield* withGitea(gitea.url, (outbound) =>
        outbound.releaseAsset(repository, '../../other', 'a b/../c.bin', 100),
      );

      expect(gitea.seen[0]?.url).toBe(
        '/owner/app/releases/download/..%2F..%2Fother/a%20b%2F..%2Fc.bin',
      );
    }).pipe(Effect.scoped),
  );
});
