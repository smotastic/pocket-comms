import { describe, expect, it } from '@effect/vitest';
import {
  ForgeUnavailableError,
  IssueNotFoundError,
  PullRequestNotFoundError,
} from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import type { ApiConnection, ApiMethod, ApiRequest } from './api.js';
import { makeGithub } from './github.js';

// The answers have the shape of GitHub's REST API (2022-11-28), cut to the fields read.

interface Seen {
  readonly method: ApiMethod;
  readonly path: string;
  readonly request: ApiRequest;
}

type Route = (
  method: ApiMethod,
  path: string,
  request: ApiRequest,
) => { readonly status: number; readonly body?: unknown } | { readonly tooLarge: true };

/** A GitHub that answers through `route` and records every request. */
const fakeGithub = (route: Route) => {
  const seen: Array<Seen> = [];
  const connection: ApiConnection = {
    web: 'https://github.com',
    request: (method, path, request) =>
      Effect.sync(() => {
        seen.push({ method, path, request });
        const answer = route(method, path, request);
        if ('tooLarge' in answer) return answer;
        const body = answer.body;
        return {
          status: answer.status,
          body: Buffer.from(
            body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body),
          ),
        };
      }),
  };
  const github = makeGithub({ connect: () => Effect.succeed(connection) });
  return { github, seen };
};

const REPOSITORY = { forge: 'github', host: 'github.com', owner: 'octo', name: 'app' } as const;
const REF = { ...REPOSITORY, number: 7 } as const;

const ghIssue = (number: number, extra: Record<string, unknown> = {}) => ({
  number,
  title: `Issue ${number}`,
  body: null,
  state: 'open',
  html_url: `https://github.com/octo/app/issues/${number}`,
  updated_at: '2026-12-08T10:00:00Z',
  labels: [{ name: 'bug' }],
  ...extra,
});

describe('GitHub through gh', () => {
  it.effect('reads the default branch, a file as raw text and a folder', () =>
    Effect.gen(function* () {
      const { github, seen } = fakeGithub((_method, path) => {
        if (path === 'repos/octo/app') return { status: 200, body: { default_branch: 'main' } };
        if (path.startsWith('repos/octo/app/contents/AGENTS.md')) {
          return { status: 200, body: '# Agents' };
        }
        if (path.startsWith('repos/octo/app/contents/.github/workflows')) {
          return { status: 200, body: [{ name: 'ci.yml' }] };
        }
        return { status: 404, body: { message: 'Not Found' } };
      });

      expect(yield* github.defaultBranch(REPOSITORY)).toEqual(Option.some('main'));
      expect(yield* github.fileText(REPOSITORY, 'main', 'AGENTS.md')).toEqual(
        Option.some('# Agents'),
      );
      expect(seen.at(-1)).toMatchObject({
        path: 'repos/octo/app/contents/AGENTS.md?ref=main',
        request: { accept: 'application/vnd.github.raw+json', maxBytes: 262144 },
      });
      expect(yield* github.entryNames(REPOSITORY, 'main', '.github/workflows')).toEqual(['ci.yml']);
      expect(yield* github.entryNames(REPOSITORY, 'main', '.gitea/workflows')).toEqual([]);
      expect(yield* github.fileText(REPOSITORY, 'main', 'missing.md')).toEqual(Option.none());
    }),
  );

  it.effect("reads a repository's description, and none when it is empty or unreadable", () =>
    Effect.gen(function* () {
      const { github } = fakeGithub((_method, path) => {
        if (path === 'repos/octo/app') {
          return { status: 200, body: { default_branch: 'main', description: 'An app' } };
        }
        if (path === 'repos/octo/bare') {
          return { status: 200, body: { default_branch: 'main', description: null } };
        }
        return { status: 404, body: { message: 'Not Found' } };
      });

      expect(yield* github.repositoryDescription(REPOSITORY)).toEqual(Option.some('An app'));
      expect(yield* github.repositoryDescription({ ...REPOSITORY, name: 'bare' })).toEqual(
        Option.none(),
      );
      expect(yield* github.repositoryDescription({ ...REPOSITORY, name: 'gone' })).toEqual(
        Option.none(),
      );
    }),
  );

  it.effect('says a file is too long for preflight', () =>
    Effect.gen(function* () {
      const { github } = fakeGithub(() => ({ tooLarge: true }));

      expect(yield* github.fileText(REPOSITORY, 'main', 'big.json').pipe(Effect.flip)).toEqual(
        new ForgeUnavailableError({
          reason: 'big.json on main is longer than GitHub reads for preflight.',
        }),
      );
    }),
  );

  it.effect('reads the push runs of a branch and the run of a tag', () =>
    Effect.gen(function* () {
      const { github, seen } = fakeGithub((_method, path) => {
        if (path.startsWith('repos/octo/app/actions/runs?branch=')) {
          return {
            status: 200,
            body: {
              workflow_runs: [
                { status: 'in_progress', conclusion: null },
                { status: 'completed', conclusion: 'success' },
              ],
            },
          };
        }
        if (path === 'repos/octo/app/git/ref/tags/v1.0.0') {
          return { status: 200, body: { object: { sha: 'tagobject', type: 'tag' } } };
        }
        if (path === 'repos/octo/app/git/tags/tagobject') {
          return { status: 200, body: { object: { sha: 'abc123', type: 'commit' } } };
        }
        if (path.startsWith('repos/octo/app/actions/runs?event=push&head_sha=abc123')) {
          return {
            status: 200,
            body: {
              workflow_runs: [
                {
                  status: 'completed',
                  conclusion: 'failure',
                  path: '.github/workflows/ci.yml',
                  head_branch: 'v1.0.0',
                },
                {
                  status: 'completed',
                  conclusion: 'success',
                  path: '.github/workflows/release.yml',
                  head_branch: 'v1.0.0',
                },
              ],
            },
          };
        }
        return { status: 404 };
      });

      expect(yield* github.pushRuns(REPOSITORY, 'main')).toEqual(
        Option.some([{ status: 'in_progress' }, { status: 'completed', conclusion: 'success' }]),
      );
      expect(seen.at(-1)?.path).toBe(
        'repos/octo/app/actions/runs?branch=main&event=push&per_page=20',
      );
      expect(yield* github.tagRun(REPOSITORY, 'release.yml', 'v1.0.0')).toEqual(
        Option.some({ status: 'completed', conclusion: 'success' }),
      );
      expect(yield* github.tagRun(REPOSITORY, 'release.yml', 'v9')).toEqual(Option.none());
    }),
  );

  it.effect('fails a commit on a failed check run, with its page', () =>
    Effect.gen(function* () {
      const { github } = fakeGithub((_method, path) =>
        path.endsWith('/status')
          ? { status: 200, body: { state: 'pending', statuses: [] } }
          : {
              status: 200,
              body: {
                check_runs: [
                  { status: 'completed', conclusion: 'success', html_url: 'https://x/1' },
                  { status: 'completed', conclusion: 'failure', html_url: 'https://x/2' },
                ],
              },
            },
      );

      expect(yield* github.commitStatus(REPOSITORY, 'abc')).toEqual(
        Option.some({ state: 'failure', failedRun: 'https://x/2' }),
      );
    }),
  );

  it.effect('passes a commit once every check is done, and waits while one runs or none ran', () =>
    Effect.gen(function* () {
      const answers = (checks: ReadonlyArray<Record<string, unknown>>) =>
        fakeGithub((_method, path) =>
          path.endsWith('/status')
            ? { status: 200, body: { state: 'pending', statuses: [] } }
            : { status: 200, body: { check_runs: checks } },
        ).github;

      const done = answers([{ status: 'completed', conclusion: 'success' }]);
      expect(yield* done.commitStatus(REPOSITORY, 'abc')).toEqual(
        Option.some({ state: 'success' }),
      );
      const going = answers([{ status: 'in_progress', conclusion: null }]);
      expect(yield* going.commitStatus(REPOSITORY, 'abc')).toEqual(
        Option.some({ state: 'pending' }),
      );
      const none = answers([]);
      expect(yield* none.commitStatus(REPOSITORY, 'abc')).toEqual(
        Option.some({ state: 'pending' }),
      );
    }),
  );

  it.effect('lists the open issues page by page, without the pull requests', () =>
    Effect.gen(function* () {
      const first = Array.from({ length: 50 }, (_, index) =>
        ghIssue(index + 1, index === 0 ? { pull_request: { url: 'x' } } : {}),
      );
      const { github, seen } = fakeGithub((_method, path) =>
        path.includes('page=1')
          ? { status: 200, body: first }
          : { status: 200, body: [ghIssue(51)] },
      );

      const issues = yield* github.openIssues(REPOSITORY);

      expect(issues).toHaveLength(50);
      expect(issues[0]).toEqual({
        number: 2,
        title: 'Issue 2',
        body: '',
        labels: ['bug'],
        updatedAt: Date.parse('2026-12-08T10:00:00Z'),
        url: 'https://github.com/octo/app/issues/2',
        state: 'open',
        pull: false,
      });
      expect(seen.map((each) => each.path)).toEqual([
        'repos/octo/app/issues?state=open&per_page=50&page=1',
        'repos/octo/app/issues?state=open&per_page=50&page=2',
      ]);
    }),
  );

  it.effect('reads, closes, edits and creates an issue', () =>
    Effect.gen(function* () {
      const { github, seen } = fakeGithub((method, path) => {
        if (path === 'repos/octo/app/issues/404') return { status: 404 };
        if (method === 'POST') return { status: 201, body: ghIssue(12) };
        return { status: 200, body: ghIssue(5) };
      });

      expect((yield* github.issue(REPOSITORY, 5)).number).toBe(5);
      expect(yield* github.issue(REPOSITORY, 404).pipe(Effect.flip)).toEqual(
        new IssueNotFoundError({ number: 404 }),
      );
      yield* github.closeIssue(REPOSITORY, 5);
      expect(seen.at(-1)).toMatchObject({
        method: 'PATCH',
        path: 'repos/octo/app/issues/5',
        request: { body: { state: 'closed' } },
      });
      yield* github.updateIssue(REPOSITORY, 5, { title: 'New', body: 'Text' });
      expect(seen.at(-1)?.request.body).toEqual({ title: 'New', body: 'Text' });
      expect(yield* github.createIssue(REPOSITORY, { title: 'T', body: 'B' })).toEqual({
        number: 12,
        url: 'https://github.com/octo/app/issues/12',
      });
      expect(seen.at(-1)).toMatchObject({
        method: 'POST',
        path: 'repos/octo/app/issues',
        request: { body: { title: 'T', body: 'B' } },
      });
    }),
  );

  it.effect('adds the in-progress label it finds, or creates it first without a #', () =>
    Effect.gen(function* () {
      const found = fakeGithub((method) =>
        method === 'GET'
          ? { status: 200, body: [{ name: 'Status/In-Progress' }] }
          : { status: 200, body: [] },
      );
      yield* found.github.markInProgress(REPOSITORY, 5);
      expect(found.seen.at(-1)).toMatchObject({
        method: 'POST',
        path: 'repos/octo/app/issues/5/labels',
        request: { body: { labels: ['Status/In-Progress'] } },
      });

      const created = fakeGithub((method) =>
        method === 'GET' ? { status: 200, body: [] } : { status: 201, body: {} },
      );
      yield* created.github.markInProgress(REPOSITORY, 5);
      expect(created.seen[1]).toMatchObject({
        method: 'POST',
        path: 'repos/octo/app/labels',
        request: { body: { name: 'status/in-progress', color: 'e3b341' } },
      });
      expect(created.seen[2]?.request.body).toEqual({ labels: ['status/in-progress'] });
    }),
  );

  it.effect('refuses to upload an image, which GitHub has no API for', () =>
    Effect.gen(function* () {
      const { github, seen } = fakeGithub(() => ({ status: 200 }));

      expect(
        yield* github
          .attachImage(REPOSITORY, 5, { name: 'a.png', kind: 'png', bytes: new Uint8Array() })
          .pipe(Effect.flip),
      ).toEqual(
        new ForgeUnavailableError({ reason: 'GitHub has no API to upload an image to an issue.' }),
      );
      expect(seen).toEqual([]);
    }),
  );

  it.effect('reads a merged pull request, its diff and its changed files', () =>
    Effect.gen(function* () {
      const files = Array.from({ length: 100 }, (_, index) => ({
        filename: `f${index}.ts`,
        status: index === 0 ? 'removed' : 'modified',
        additions: 1,
        deletions: 2,
      }));
      const { github, seen } = fakeGithub((_method, path, request) => {
        if (path === 'repos/octo/app/pulls/7' && request.accept === undefined) {
          return {
            status: 200,
            body: {
              title: 'Add it',
              state: 'closed',
              merged: true,
              merge_commit_sha: 'm1',
              html_url: 'https://github.com/octo/app/pull/7',
            },
          };
        }
        if (path === 'repos/octo/app/pulls/7') return { status: 200, body: 'diff --git a/x b/x\n' };
        if (path.endsWith('&page=1')) return { status: 200, body: files };
        if (path.endsWith('&page=2')) {
          return {
            status: 200,
            body: [
              {
                filename: 'new.ts',
                previous_filename: 'old.ts',
                status: 'renamed',
                additions: 0,
                deletions: 0,
              },
            ],
          };
        }
        return { status: 404 };
      });

      expect(yield* github.pullRequest(REF)).toEqual({
        title: 'Add it',
        state: 'merged',
        url: 'https://github.com/octo/app/pull/7',
        mergeCommit: 'm1',
      });
      expect(yield* github.pullRequestDiff(REF, 1000)).toEqual(Option.some('diff --git a/x b/x\n'));
      expect(seen.at(-1)?.request).toMatchObject({
        accept: 'application/vnd.github.diff',
        maxBytes: 1000,
      });
      const changed = yield* github.pullRequestFiles(REF);
      expect(changed).toHaveLength(101);
      expect(changed[0]).toMatchObject({ path: 'f0.ts', kind: 'deleted', deletions: 2 });
      expect(changed[100]).toMatchObject({
        path: 'new.ts',
        previousPath: 'old.ts',
        kind: 'renamed',
      });
    }),
  );

  it.effect('answers no diff past the limit, and a missing pull request', () =>
    Effect.gen(function* () {
      const large = fakeGithub(() => ({ tooLarge: true }));
      expect(yield* large.github.pullRequestDiff(REF, 10)).toEqual(Option.none());

      const missing = fakeGithub(() => ({ status: 404 }));
      expect(yield* missing.github.pullRequest(REF).pipe(Effect.flip)).toEqual(
        new PullRequestNotFoundError({ owner: 'octo', name: 'app', number: 7 }),
      );
    }),
  );

  it.effect("says GitHub refused gh's login", () =>
    Effect.gen(function* () {
      const { github } = fakeGithub(() => ({ status: 401 }));

      expect(yield* github.openIssues(REPOSITORY).pipe(Effect.flip)).toEqual(
        new ForgeUnavailableError({ reason: "GitHub refused gh's login (401)." }),
      );
    }),
  );
});
