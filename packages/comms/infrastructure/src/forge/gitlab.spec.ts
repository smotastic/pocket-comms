import { describe, expect, it } from '@effect/vitest';
import {
  ForgeUnavailableError,
  IssueNotFoundError,
  PullRequestNotFoundError,
} from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ApiConnection, ApiMethod, ApiRequest } from './api.js';
import type { CliRunner } from './cli.js';
import { glabConnection, makeGitlab, type GitlabConnection } from './gitlab.js';

// The answers have the shape of GitLab's REST API (v4), cut to the fields read.

interface Seen {
  readonly method: ApiMethod;
  readonly path: string;
  readonly request: ApiRequest;
}

type Route = (
  method: ApiMethod,
  path: string,
) => { readonly status: number; readonly body?: unknown };

const asAnswer = (answer: { readonly status: number; readonly body?: unknown }) => ({
  status: answer.status,
  body: Buffer.from(
    answer.body === undefined
      ? ''
      : typeof answer.body === 'string'
        ? answer.body
        : JSON.stringify(answer.body),
  ),
});

/** A GitLab that answers through `route` and records every request and upload. */
const fakeGitlab = (route: Route) => {
  const seen: Array<Seen> = [];
  const uploads: Array<{ readonly path: string; readonly form: FormData }> = [];
  const connection: GitlabConnection = {
    web: 'https://gitlab.work.test',
    request: (method, path, request) =>
      Effect.sync(() => {
        seen.push({ method, path, request });
        return asAnswer(route(method, path));
      }),
    upload: (path, form) =>
      Effect.sync(() => {
        uploads.push({ path, form });
        return asAnswer(route('POST', path));
      }),
  };
  const gitlab = makeGitlab({ connect: () => Effect.succeed(connection) });
  return { gitlab, seen, uploads };
};

const REPOSITORY = {
  forge: 'gitlab',
  host: 'gitlab.work.test',
  owner: 'team',
  name: 'app',
} as const;
const REF = {
  forge: 'gitlab',
  host: 'gitlab.work.test',
  owner: 'team',
  name: 'app',
  number: 4,
} as const;
const PROJECT = 'projects/team%2Fapp';

const glIssue = (iid: number, extra: Record<string, unknown> = {}) => ({
  iid,
  title: `Issue ${iid}`,
  description: null,
  state: 'opened',
  web_url: `https://gitlab.work.test/team/app/-/issues/${iid}`,
  updated_at: '2026-12-08T10:00:00Z',
  labels: ['bug'],
  ...extra,
});

describe('GitLab through glab', () => {
  it.effect('reads the default branch, a file, a folder from the tree and a file entry', () =>
    Effect.gen(function* () {
      const { gitlab, seen } = fakeGitlab((_method, path) => {
        if (path === PROJECT) return { status: 200, body: { default_branch: 'main' } };
        if (path.startsWith(`${PROJECT}/repository/files/AGENTS.md/raw`)) {
          return { status: 200, body: '# Agents' };
        }
        if (path.startsWith(`${PROJECT}/repository/tree?path=.gitlab`)) {
          return { status: 200, body: [{ name: 'ci.yml' }] };
        }
        if (path.startsWith(`${PROJECT}/repository/tree`)) return { status: 200, body: [] };
        if (path.startsWith(`${PROJECT}/repository/files/AGENTS.md?ref=`)) {
          return { status: 200, body: { file_name: 'AGENTS.md' } };
        }
        return { status: 404 };
      });

      expect(yield* gitlab.defaultBranch(REPOSITORY)).toEqual(Option.some('main'));
      expect(yield* gitlab.fileText(REPOSITORY, 'main', 'AGENTS.md')).toEqual(
        Option.some('# Agents'),
      );
      expect(yield* gitlab.entryNames(REPOSITORY, 'main', '.gitlab')).toEqual(['ci.yml']);
      expect(yield* gitlab.entryNames(REPOSITORY, 'main', 'AGENTS.md')).toEqual(['AGENTS.md']);
      expect(yield* gitlab.entryNames(REPOSITORY, 'main', '.github/workflows')).toEqual([]);
      expect(seen.at(-2)?.path).toBe(
        `${PROJECT}/repository/tree?path=.github%2Fworkflows&ref=main&per_page=100`,
      );
    }),
  );

  it.effect("reads a project's description, and none when it is empty or unreadable", () =>
    Effect.gen(function* () {
      const { gitlab } = fakeGitlab((_method, path) =>
        path === PROJECT
          ? { status: 200, body: { default_branch: 'main', description: 'An app' } }
          : { status: 404 },
      );

      expect(yield* gitlab.repositoryDescription(REPOSITORY)).toEqual(Option.some('An app'));
      expect(yield* gitlab.repositoryDescription({ ...REPOSITORY, name: 'gone' })).toEqual(
        Option.none(),
      );
      const { gitlab: bare } = fakeGitlab(() => ({
        status: 200,
        body: { default_branch: null, description: null },
      }));
      expect(yield* bare.repositoryDescription(REPOSITORY)).toEqual(Option.none());
    }),
  );

  it.effect('has no default branch for an empty project', () =>
    Effect.gen(function* () {
      const { gitlab } = fakeGitlab(() => ({ status: 200, body: { default_branch: null } }));

      expect(yield* gitlab.defaultBranch(REPOSITORY)).toEqual(Option.none());
    }),
  );

  it.effect("reads pipelines as CI runs, and a tag's newest pipeline", () =>
    Effect.gen(function* () {
      const { gitlab, seen } = fakeGitlab((_method, path) =>
        path.includes('ref=v1')
          ? { status: 200, body: [{ status: 'failed' }] }
          : {
              status: 200,
              body: [{ status: 'running' }, { status: 'success' }, { status: 'canceled' }],
            },
      );

      expect(yield* gitlab.pushRuns(REPOSITORY, 'main')).toEqual(
        Option.some([
          { status: 'running' },
          { status: 'completed', conclusion: 'success' },
          { status: 'completed', conclusion: 'cancelled' },
        ]),
      );
      expect(seen.at(-1)?.path).toBe(`${PROJECT}/pipelines?ref=main&source=push&per_page=20`);
      expect(yield* gitlab.tagRun(REPOSITORY, 'release.yml', 'v1')).toEqual(
        Option.some({ status: 'completed', conclusion: 'failure' }),
      );
    }),
  );

  it.effect("reads a commit's statuses: a failed job fails it unless it may fail", () =>
    Effect.gen(function* () {
      const status = (statuses: ReadonlyArray<Record<string, unknown>>) =>
        fakeGitlab(() => ({ status: 200, body: statuses })).gitlab.commitStatus(REPOSITORY, 'abc');

      expect(
        yield* status([
          { status: 'success' },
          { status: 'failed', target_url: 'https://gitlab.work.test/team/app/-/jobs/9' },
        ]),
      ).toEqual(
        Option.some({ state: 'failure', failedRun: 'https://gitlab.work.test/team/app/-/jobs/9' }),
      );
      expect(
        yield* status([{ status: 'success' }, { status: 'failed', allow_failure: true }]),
      ).toEqual(Option.some({ state: 'success' }));
      expect(yield* status([{ status: 'success' }, { status: 'running' }])).toEqual(
        Option.some({ state: 'pending' }),
      );
      expect(yield* status([])).toEqual(Option.some({ state: 'pending' }));
    }),
  );

  it.effect('lists the open issues with their iid as number', () =>
    Effect.gen(function* () {
      const { gitlab, seen } = fakeGitlab(() => ({ status: 200, body: [glIssue(3)] }));

      expect(yield* gitlab.openIssues(REPOSITORY)).toEqual([
        {
          number: 3,
          title: 'Issue 3',
          body: '',
          labels: ['bug'],
          updatedAt: Date.parse('2026-12-08T10:00:00Z'),
          url: 'https://gitlab.work.test/team/app/-/issues/3',
          state: 'open',
          pull: false,
        },
      ]);
      expect(seen[0]?.path).toBe(`${PROJECT}/issues?state=opened&per_page=50&page=1`);
    }),
  );

  it.effect('reads, closes, edits and creates an issue', () =>
    Effect.gen(function* () {
      const { gitlab, seen } = fakeGitlab((method, path) => {
        if (path.endsWith('/issues/404')) return { status: 404 };
        if (method === 'POST') return { status: 201, body: glIssue(12) };
        return { status: 200, body: glIssue(5, { state: 'closed' }) };
      });

      expect(yield* gitlab.issue(REPOSITORY, 5)).toMatchObject({ number: 5, state: 'closed' });
      expect(yield* gitlab.issue(REPOSITORY, 404).pipe(Effect.flip)).toEqual(
        new IssueNotFoundError({ number: 404 }),
      );
      yield* gitlab.closeIssue(REPOSITORY, 5);
      expect(seen.at(-1)).toMatchObject({
        method: 'PUT',
        path: `${PROJECT}/issues/5`,
        request: { body: { state_event: 'close' } },
      });
      yield* gitlab.updateIssue(REPOSITORY, 5, { title: 'New', body: 'Text' });
      expect(seen.at(-1)?.request.body).toEqual({ title: 'New', description: 'Text' });
      expect(yield* gitlab.createIssue(REPOSITORY, { title: 'T', body: 'B' })).toEqual({
        number: 12,
        url: 'https://gitlab.work.test/team/app/-/issues/12',
      });
      expect(seen.at(-1)?.request.body).toEqual({ title: 'T', description: 'B' });
    }),
  );

  it.effect('adds the in-progress label with add_labels, creating it first when missing', () =>
    Effect.gen(function* () {
      const { gitlab, seen } = fakeGitlab((method) =>
        method === 'GET' ? { status: 200, body: [{ name: 'bug' }] } : { status: 201, body: {} },
      );

      yield* gitlab.markInProgress(REPOSITORY, 5);

      expect(seen[1]).toMatchObject({
        method: 'POST',
        path: `${PROJECT}/labels`,
        request: { body: { name: 'status/in-progress', color: '#e3b341' } },
      });
      expect(seen[2]).toMatchObject({
        method: 'PUT',
        path: `${PROJECT}/issues/5`,
        request: { body: { add_labels: 'status/in-progress' } },
      });
    }),
  );

  it.effect('uploads an image to the project and answers its full link', () =>
    Effect.gen(function* () {
      const { gitlab, uploads } = fakeGitlab(() => ({
        status: 201,
        body: { url: '/uploads/h/a.png', full_path: '/-/project/7/uploads/h/a.png' },
      }));

      const link = yield* gitlab.attachImage(REPOSITORY, 5, {
        name: 'a.png',
        kind: 'png',
        bytes: new Uint8Array([1, 2]),
      });

      expect(link).toBe('https://gitlab.work.test/-/project/7/uploads/h/a.png');
      expect(uploads[0]?.path).toBe(`${PROJECT}/uploads`);
      const file = uploads[0]?.form.get('file');
      expect(file instanceof Blob ? file.type : undefined).toBe('image/png');

      const older = fakeGitlab(() => ({ status: 201, body: { url: '/uploads/h/a.png' } }));
      expect(
        yield* older.gitlab.attachImage(REPOSITORY, 5, {
          name: 'a.png',
          kind: 'png',
          bytes: new Uint8Array([1]),
        }),
      ).toBe('https://gitlab.work.test/team/app/uploads/h/a.png');
    }),
  );

  it.effect('reads a merged merge request with its squash commit, its diff and its files', () =>
    Effect.gen(function* () {
      const diffs = [
        {
          old_path: 'a.ts',
          new_path: 'a.ts',
          diff: '@@ -1 +1,2 @@\n-x\n+y\n+z\n',
          new_file: false,
          renamed_file: false,
          deleted_file: false,
        },
        {
          old_path: 'old.ts',
          new_path: 'new.ts',
          diff: '',
          new_file: false,
          renamed_file: true,
          deleted_file: false,
        },
      ];
      const { gitlab } = fakeGitlab((_method, path) =>
        path.includes('/diffs')
          ? { status: 200, body: diffs }
          : {
              status: 200,
              body: {
                title: 'Add it',
                state: 'merged',
                merge_commit_sha: null,
                squash_commit_sha: 's1',
                web_url: 'https://gitlab.work.test/team/app/-/merge_requests/4',
              },
            },
      );

      expect(yield* gitlab.pullRequest(REF)).toEqual({
        title: 'Add it',
        state: 'merged',
        url: 'https://gitlab.work.test/team/app/-/merge_requests/4',
        mergeCommit: 's1',
      });
      expect(yield* gitlab.pullRequestDiff(REF, 10_000)).toEqual(
        Option.some(
          'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1,2 @@\n-x\n+y\n+z\n' +
            'diff --git a/old.ts b/new.ts\nrename from old.ts\nrename to new.ts\n',
        ),
      );
      expect(yield* gitlab.pullRequestDiff(REF, 20)).toEqual(Option.none());
      expect(yield* gitlab.pullRequestFiles(REF)).toEqual([
        {
          path: 'a.ts',
          kind: 'modified',
          additions: 2,
          deletions: 1,
          shown: { kind: 'too-large' },
        },
        {
          path: 'new.ts',
          previousPath: 'old.ts',
          kind: 'renamed',
          additions: 0,
          deletions: 0,
          shown: { kind: 'too-large' },
        },
      ]);
    }),
  );

  it.effect('says when a merge request is missing, and when GitLab refused the login', () =>
    Effect.gen(function* () {
      const missing = fakeGitlab(() => ({ status: 404 }));
      expect(yield* missing.gitlab.pullRequest(REF).pipe(Effect.flip)).toEqual(
        new PullRequestNotFoundError({ owner: 'team', name: 'app', number: 4 }),
      );
      const refused = fakeGitlab(() => ({ status: 403 }));
      expect(yield* refused.gitlab.openIssues(REPOSITORY).pipe(Effect.flip)).toEqual(
        new ForgeUnavailableError({ reason: "GitLab refused glab's login (403)." }),
      );
    }),
  );
});

describe("glab's upload", () => {
  const api: ApiConnection = {
    web: 'https://gitlab.work.test',
    request: () => Effect.die('no request'),
  };

  it.effect('sends the form with the token glab keeps for the host, and never shows it', () =>
    Effect.gen(function* () {
      const server = yield* Effect.acquireRelease(
        Effect.callback<{
          readonly port: number;
          readonly token: () => string | undefined;
          readonly close: () => void;
        }>((resume) => {
          let token: string | undefined;
          const http = createServer((request, response) => {
            token = request.headers['private-token'] as string | undefined;
            request.resume();
            request.on('end', () => {
              response.writeHead(201, { 'content-type': 'application/json' });
              response.end('{"url":"/uploads/x.png"}');
            });
          });
          http.listen(0, '127.0.0.1', () =>
            resume(
              Effect.succeed({
                port: (http.address() as AddressInfo).port,
                token: () => token,
                close: () => http.close(),
              }),
            ),
          );
        }),
        (opened) => Effect.sync(() => opened.close()),
      );
      const host = `127.0.0.1:${server.port}`;
      const calls: Array<ReadonlyArray<string>> = [];
      const run: CliRunner = (program, args) =>
        Effect.sync(() => {
          calls.push([program, ...args]);
          const value = args[2] === 'token' ? 'glpat-secret' : 'http';
          return { code: 0, stdout: Buffer.from(`${value}\n`), stderr: '', missing: false };
        });

      const answer = yield* glabConnection(host, api, { run }).upload(
        'projects/team%2Fapp/uploads',
        new FormData(),
        '5 seconds',
      );

      expect(answer.status).toBe(201);
      expect(server.token()).toBe('glpat-secret');
      expect(calls[0]).toEqual(['glab', 'config', 'get', 'token', '--host', host]);
      expect(JSON.stringify(answer)).not.toContain('glpat-secret');
    }).pipe(Effect.scoped),
  );

  it.effect('says when glab keeps no token for the host', () =>
    Effect.gen(function* () {
      const run: CliRunner = () =>
        Effect.succeed({ code: 1, stdout: Buffer.alloc(0), stderr: '', missing: false });

      expect(
        yield* glabConnection('gitlab.work.test', api, { run })
          .upload('x', new FormData(), '5 seconds')
          .pipe(Effect.flip),
      ).toEqual(
        new ForgeUnavailableError({
          reason: "glab's login for gitlab.work.test has no token to upload with.",
        }),
      );
    }),
  );

  it.effect('names a project in nested groups by its whole path', () =>
    Effect.gen(function* () {
      const { gitlab, seen } = fakeGitlab((_method, path) =>
        path === 'projects/group%2Fsub%2Fapp'
          ? { status: 200, body: { default_branch: 'main' } }
          : { status: 404 },
      );

      expect(
        yield* gitlab.defaultBranch({ ...REPOSITORY, owner: 'group/sub', name: 'app' }),
      ).toEqual(Option.some('main'));
      expect(seen.map((each) => each.path)).toContain('projects/group%2Fsub%2Fapp');
    }),
  );
});
