import { describe, expect, it } from '@effect/vitest';
import { MissionBotOutbound } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitEnvironment } from '../repositories/git.js';
import { layer, missionSettings } from './layer.js';

const TOKEN = 'bot-token-0123456789';
const repository = { forge: 'gitea' as const, host: 'gitea.test', owner: 'owner', name: 'app' };

interface Seen {
  readonly method: string | undefined;
  readonly path: string;
  readonly authorization: string | undefined;
  readonly body?: unknown;
}

type Route = (
  path: string,
  method: string | undefined,
  body: unknown,
) => { status: number; body: unknown };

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
            const path = (request.url ?? '/').replace('/api/v1', '');
            const parsed: unknown = sent === '' ? undefined : JSON.parse(sent);
            seen.push({
              method: request.method,
              path,
              authorization: request.headers.authorization,
              ...(parsed === undefined ? {} : { body: parsed }),
            });
            const { status, body } = route(path, request.method, parsed);
            response.writeHead(status, { 'content-type': 'application/json' });
            response.end(JSON.stringify(body));
          });
        });
        server.listen(0, '127.0.0.1', () => {
          const { port } = server.address() as AddressInfo;
          resume(
            Effect.succeed({ url: `http://127.0.0.1:${port}`, seen, close: () => server.close() }),
          );
        });
      },
    ),
    (gitea) => Effect.sync(() => gitea.close()),
  );

const bot = (
  url: string,
  token: string | null = TOKEN,
  stateDir = mkdtempSync(join(tmpdir(), 'bot-')),
) =>
  MissionBotOutbound.pipe(
    Effect.provide(
      layer({
        stateDir,
        settingsPath: '/release/mission/claude-settings.json',
        tokenFor: () => (token === null ? Option.none() : Option.some(Redacted.make(token))),
        anyToken: () => token !== null,
        giteaUrlFor: (host) => (host === 'gitea.test' ? url : undefined),
        defaultHost: () => 'gitea.test',
      }),
    ),
  );

describe('the mission bot target (spec 067)', () => {
  it.effect('reads its tokens at each use, so a token saved in Settings applies at once', () =>
    Effect.gen(function* () {
      const tokens = new Map<string, string>();
      const missionBot = yield* MissionBotOutbound.pipe(
        Effect.provide(
          layer({
            stateDir: mkdtempSync(join(tmpdir(), 'bot-')),
            settingsPath: '/release/mission/claude-settings.json',
            tokenFor: (host) => Option.map(Option.fromNullishOr(tokens.get(host)), Redacted.make),
            anyToken: () => tokens.size > 0,
            giteaUrlFor: () => 'http://gitea.test',
            defaultHost: () => undefined,
          }),
        ),
      );
      const onGithub = { forge: 'github' as const, host: 'github.com', owner: 'o', name: 'r' };
      expect(missionBot.configured).toBe(false);
      expect(missionBot.configuredFor(onGithub)).toBe(false);
      tokens.set('github.com', TOKEN);
      expect(missionBot.configured).toBe(true);
      expect(missionBot.configuredFor(onGithub)).toBe(true);
      expect(missionBot.configuredFor(repository)).toBe(false);
      expect(yield* missionBot.facts(repository)).toEqual({ _tag: 'NoToken', host: 'gitea.test' });
    }),
  );

  it.effect('works on the Gitea host of a mission kept before spec 067, which has no host', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea(() => ({ status: 201, body: {} }));
      yield* (yield* bot(gitea.url)).comment({ ...repository, host: '' }, 7, 'Hi');
      expect(gitea.seen.map((each) => each.path)).toEqual(['/repos/owner/app/issues/7/comments']);
    }).pipe(Effect.scoped),
  );
});

/** A repository's labels; a created label gets the id 99 and is listed from then on. */
const labelsRoute = (start: ReadonlyArray<{ id: number; name: string }>): Route => {
  const labels = [...start];
  return (path, method, body) => {
    if (method === 'GET' && path.startsWith('/repos/owner/app/labels')) {
      return { status: 200, body: labels };
    }
    if (method === 'POST' && path === '/repos/owner/app/labels') {
      const name =
        typeof body === 'object' && body !== null && 'name' in body ? String(body.name) : '';
      labels.push({ id: 99, name });
      return { status: 201, body: { id: 99, name } };
    }
    return { status: method === 'DELETE' ? 204 : 200, body: [] };
  };
};

describe('the mission bot', () => {
  it.effect('refuses every write without a token, and says so in the facts', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea(() => ({ status: 200, body: {} }));
      const missions = yield* bot(gitea.url, null);

      expect(missions.configured).toBe(false);
      expect(yield* missions.facts(repository)).toEqual({ _tag: 'NoToken', host: 'gitea.test' });
      const refused = yield* missions.comment(repository, 7, 'Hi').pipe(Effect.flip);
      expect(refused.reason).toBe(
        'Missions have no bot token for gitea.test: set its mission bot token in Settings, under The forge.',
      );
      expect(gitea.seen).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect('reads whether it may push and write issues, with its own token', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea((path, method) => {
        if (method === 'GET' && path === '/repos/owner/app') {
          return { status: 200, body: { permissions: { push: true } } };
        }
        if (method === 'POST' && path === '/repos/owner/app/labels') {
          return { status: 422, body: { message: '[Name]: Required' } };
        }
        return { status: 404, body: {} };
      });
      const missions = yield* bot(gitea.url);

      expect(yield* missions.facts(repository)).toEqual({
        _tag: 'Read',
        canPush: true,
        canWriteIssues: true,
      });
      expect(yield* missions.facts({ ...repository, name: 'other' })).toEqual({
        _tag: 'Read',
        canPush: false,
        canWriteIssues: false,
      });
      expect(gitea.seen[0]?.authorization).toBe(`token ${TOKEN}`);
      // The probe has an empty body, which Gitea refuses after the scope check and before a write.
      expect(gitea.seen[1]).toEqual(
        expect.objectContaining({ method: 'POST', path: '/repos/owner/app/labels', body: {} }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect('reads that a token without write:issue may not write issues', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea((_path, method) =>
        method === 'GET'
          ? { status: 200, body: { permissions: { push: true } } }
          : {
              status: 403,
              body: {
                message:
                  'token does not have at least one of required scope(s), required=[write:issue]',
              },
            },
      );

      expect(yield* (yield* bot(gitea.url)).facts(repository)).toEqual({
        _tag: 'Read',
        canPush: true,
        canWriteIssues: false,
      });
    }).pipe(Effect.scoped),
  );

  it.effect('does not probe issues without push, and names an unknown answer to the probe', () =>
    Effect.gen(function* () {
      const readOnly = yield* fakeGitea(() => ({ status: 200, body: { permissions: {} } }));
      expect(yield* (yield* bot(readOnly.url)).facts(repository)).toEqual({
        _tag: 'Read',
        canPush: false,
        canWriteIssues: false,
      });
      expect(readOnly.seen.map((each) => each.method)).toEqual(['GET']);

      const broken = yield* fakeGitea((_path, method) =>
        method === 'GET'
          ? { status: 200, body: { permissions: { push: true } } }
          : { status: 502, body: {} },
      );
      expect(yield* (yield* bot(broken.url)).facts(repository)).toEqual({
        _tag: 'Unreadable',
        reason: 'Gitea answered 502.',
      });
    }).pipe(Effect.scoped),
  );

  it.effect('sets the lane label, creating it, and removes the other lane', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea(labelsRoute([{ id: 3, name: 'mission:full-flight' }]));
      yield* (yield* bot(gitea.url)).setLane(repository, 7, 'hop');

      expect(gitea.seen.filter((each) => each.method !== 'GET')).toEqual([
        expect.objectContaining({ method: 'DELETE', path: '/repos/owner/app/issues/7/labels/3' }),
        expect.objectContaining({
          method: 'POST',
          path: '/repos/owner/app/labels',
          body: expect.objectContaining({ name: 'mission:hop' }),
        }),
        expect.objectContaining({
          method: 'POST',
          path: '/repos/owner/app/issues/7/labels',
          body: { labels: [99] },
        }),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('relabels: removes the named labels it has, adds one, creating it (spec 038)', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea(
        labelsRoute([
          { id: 3, name: 'mission:hop' },
          { id: 4, name: 'bug' },
        ]),
      );
      yield* (yield* bot(gitea.url)).relabel(
        repository,
        7,
        'autopilot:not-ready',
        { color: '#0e8a16', description: 'Autopilot' },
        ['mission:hop', 'mission:full-flight', 'autopilot:not-ready'],
      );

      expect(gitea.seen.filter((each) => each.method !== 'GET')).toEqual([
        expect.objectContaining({ method: 'DELETE', path: '/repos/owner/app/issues/7/labels/3' }),
        expect.objectContaining({
          method: 'POST',
          path: '/repos/owner/app/labels',
          body: expect.objectContaining({ name: 'autopilot:not-ready' }),
        }),
        expect.objectContaining({
          method: 'POST',
          path: '/repos/owner/app/issues/7/labels',
          body: { labels: [99] },
        }),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('writes the mission settings with the usage status line (spec 038)', () =>
    Effect.gen(function* () {
      const stateDir = mkdtempSync(join(tmpdir(), 'comms-state-'));
      const shipped = join(stateDir, 'shipped.json');
      writeFileSync(shipped, '{"permissions":{"defaultMode":"auto"}}');
      const path = yield* missionSettings(shipped, stateDir, [
        '/usr/bin/node',
        "/release/it's/mission-statusline.js",
        join(stateDir, 'limits'),
      ]);

      expect(path).toBe(join(stateDir, 'mission', 'claude-settings.json'));
      expect(JSON.parse(readFileSync(path, 'utf-8'))).toEqual({
        permissions: { defaultMode: 'auto' },
        statusLine: {
          type: 'command',
          command: `'/usr/bin/node' '/release/it'\\''s/mission-statusline.js' '${join(stateDir, 'limits')}'`,
          padding: 0,
        },
      });
      expect(statSync(path).mode & 0o777).toBe(0o600);
      expect(yield* missionSettings(join(stateDir, 'missing.json'), stateDir, ['s'])).toBe(
        join(stateDir, 'missing.json'),
      );
    }),
  );

  it.effect('marks and unmarks the issue in progress, and comments', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea(labelsRoute([{ id: 5, name: 'status/in-progress' }]));
      const missions = yield* bot(gitea.url);
      yield* missions.markInProgress(repository, 7);
      yield* missions.unmarkInProgress(repository, 7);
      yield* missions.comment(repository, 7, 'Mission started.');

      expect(gitea.seen.filter((each) => each.method !== 'GET')).toEqual([
        expect.objectContaining({ method: 'POST', body: { labels: [5] } }),
        expect.objectContaining({ method: 'DELETE', path: '/repos/owner/app/issues/7/labels/5' }),
        expect.objectContaining({
          method: 'POST',
          path: '/repos/owner/app/issues/7/comments',
          body: { body: 'Mission started.' },
        }),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('unmarks an issue whose in-progress label is already gone', () =>
    Effect.gen(function* () {
      const inProgress = labelsRoute([{ id: 5, name: 'status/in-progress' }]);
      const removed = yield* fakeGitea((path, method) =>
        method === 'DELETE' ? { status: 404, body: {} } : inProgress(path, method, undefined),
      );
      yield* (yield* bot(removed.url)).unmarkInProgress(repository, 7);
      expect(removed.seen.filter((each) => each.method === 'DELETE')).toHaveLength(1);

      const never = yield* fakeGitea(labelsRoute([{ id: 3, name: 'mission:hop' }]));
      yield* (yield* bot(never.url)).unmarkInProgress(repository, 7);
      expect(never.seen.filter((each) => each.method !== 'GET')).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("sets the bot's git identity in the worktree only", () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea((path) =>
        path === '/user'
          ? { status: 200, body: { login: 'mission-control', email: 'bot@example.test' } }
          : { status: 404, body: {} },
      );
      const root = mkdtempSync(join(tmpdir(), 'bot-repo-'));
      const main = join(root, 'main');
      const worktree = join(root, 'mission');
      // Without the variables that pick a repository: a git hook sets GIT_DIR, and git would
      // otherwise write into the repository the hook runs for.
      const env = gitEnvironment(process.env);
      const git = (cwd: string, ...args: ReadonlyArray<string>) =>
        execFileSync('git', [...args], { cwd, env, encoding: 'utf8' }).trim();
      execFileSync('git', ['init', '-q', main], { env });
      git(main, 'config', 'user.name', 'Owner');
      git(main, 'config', 'user.email', 'owner@example.test');
      git(main, 'config', 'commit.gpgsign', 'false');
      git(main, 'commit', '-q', '--allow-empty', '-m', 'start');
      git(main, 'worktree', 'add', '-q', '-b', 'fix/7-x', worktree);
      const stateDir = mkdtempSync(join(tmpdir(), 'bot-state-'));

      yield* (yield* bot(gitea.url, TOKEN, stateDir)).prepareWorktree(worktree, repository);

      expect(git(worktree, 'config', 'user.name')).toBe('mission-control');
      expect(git(worktree, 'config', 'user.email')).toBe('bot@example.test');
      expect(git(worktree, 'config', 'remote.origin.pushurl')).toBe(`${gitea.url}/owner/app.git`);
      const helpers = execFileSync(
        'git',
        ['config', '--worktree', '--get-all', 'credential.helper'],
        { cwd: worktree, env, encoding: 'utf8' },
      );
      expect(helpers).toBe('\n');
      expect(git(main, 'config', 'user.name')).toBe('Owner');
      const credentials = join(stateDir, 'mission', 'credentials', 'gitea.test');
      expect(readFileSync(credentials, 'utf8')).toBe(
        `username=mission-control\npassword=${TOKEN}\n`,
      );
      expect(statSync(credentials).mode & 0o777).toBe(0o600);

      // git reads the token through the helper, and a refused login cannot erase it.
      const server = new URL(gitea.url);
      const ask = `protocol=http\nhost=${server.host}\n\n`;
      const credential = (action: string) =>
        execFileSync('git', ['credential', action], {
          cwd: worktree,
          env,
          input: ask,
          encoding: 'utf8',
        });
      expect(credential('fill')).toContain(`password=${TOKEN}`);
      credential('reject');
      expect(readFileSync(credentials, 'utf8')).toContain(TOKEN);
    }).pipe(Effect.scoped),
  );

  it.effect('pushes a tag, accepts the same tag on the same commit, refuses another commit', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea((path, method) => {
        if (method === 'POST' && path === '/repos/owner/app/tags') {
          return { status: 201, body: { name: 'app-v1.0.0' } };
        }
        return { status: 404, body: {} };
      });
      const missions = yield* bot(gitea.url);
      yield* missions.pushTag(repository, 'app-v1.0.0', 'abc');
      expect(gitea.seen[0]).toMatchObject({
        method: 'POST',
        path: '/repos/owner/app/tags',
        body: { tag_name: 'app-v1.0.0', target: 'abc' },
      });

      const exists = yield* fakeGitea((path, method) => {
        if (method === 'POST') return { status: 409, body: { message: 'exists' } };
        if (path === '/repos/owner/app/tags/app-v1.0.0') {
          return { status: 200, body: { name: 'app-v1.0.0', commit: { sha: 'abc' } } };
        }
        return { status: 404, body: {} };
      });
      const again = yield* bot(exists.url);
      yield* again.pushTag(repository, 'app-v1.0.0', 'abc');
      const other = yield* again.pushTag(repository, 'app-v1.0.0', 'def').pipe(Effect.flip);
      expect(other.reason).toBe('The tag app-v1.0.0 exists already on another commit.');
    }).pipe(Effect.scoped),
  );

  it.effect('opens an issue and answers its number', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea((path, method) =>
        method === 'POST' && path === '/repos/owner/app/issues'
          ? { status: 201, body: { number: 41 } }
          : { status: 404, body: {} },
      );
      const missions = yield* bot(gitea.url);
      expect(yield* missions.openIssue(repository, { title: 'Fix it', body: 'Output.' })).toBe(41);
      expect(gitea.seen[0]?.body).toEqual({ title: 'Fix it', body: 'Output.' });
    }).pipe(Effect.scoped),
  );

  it.effect('closes an issue after a comment (spec 037)', () =>
    Effect.gen(function* () {
      const gitea = yield* fakeGitea((path, method) =>
        method === 'POST' && path === '/repos/owner/app/issues/42/comments'
          ? { status: 201, body: {} }
          : method === 'PATCH' && path === '/repos/owner/app/issues/42'
            ? { status: 201, body: {} }
            : { status: 404, body: {} },
      );
      const missions = yield* bot(gitea.url);
      yield* missions.closeIssue(repository, 42, 'Resumed by the owner.');
      expect(gitea.seen.map((each) => [each.method, each.path, each.body])).toEqual([
        ['POST', '/repos/owner/app/issues/42/comments', { body: 'Resumed by the owner.' }],
        ['PATCH', '/repos/owner/app/issues/42', { state: 'closed' }],
      ]);
      const gone = yield* missions.closeIssue(repository, 7, 'x').pipe(Effect.flip);
      expect(gone.reason).toContain('#7');
    }).pipe(Effect.scoped),
  );
});
