import { describe, expect, it } from '@effect/vitest';
import { MissionBotOutbound } from '@pocket-comms/comms-application';
import type { ForgeRepository } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CliRunner } from '../forge/cli.js';
import { gitEnvironment } from '../repositories/git.js';
import { layer } from './layer.js';

// The mission bot on GitHub and GitLab (spec 067): every request goes through `gh api` or
// `glab api` with the bot's token in that command's environment, never in its arguments.

const TOKEN = 'bot-token-0123456789';

interface Call {
  readonly program: string;
  readonly args: ReadonlyArray<string>;
  readonly method: string;
  readonly path: string;
  readonly host: string;
  readonly env: Readonly<Record<string, string>>;
  readonly body: unknown;
}

type Answer = { readonly status: number; readonly body?: unknown };

/** A fake `gh` and `glab`: it records each call and answers by method and path. */
const fakeCli = (route: (method: string, path: string, body: unknown) => Answer) => {
  const calls: Array<Call> = [];
  const run: CliRunner = (program, args, options) =>
    Effect.sync(() => {
      const after = (flag: string) => args[args.indexOf(flag) + 1] ?? '';
      const input = args.includes('--input') ? after('--input') : undefined;
      const body: unknown =
        input === undefined ? undefined : JSON.parse(readFileSync(input, 'utf8'));
      const call = {
        program,
        args,
        method: after('--method'),
        path: args.at(-1) ?? '',
        host: after('--hostname'),
        env: options?.env ?? {},
        body,
      };
      calls.push(call);
      const answer = route(call.method, call.path, body);
      return {
        code: answer.status >= 400 ? 1 : 0,
        stdout: Buffer.from(
          `HTTP/2.0 ${answer.status} X\r\n\r\n${answer.body === undefined ? '' : JSON.stringify(answer.body)}`,
        ),
        stderr: '',
        missing: false,
      };
    });
  return { run, calls };
};

const bot = (run: CliRunner, stateDir = mkdtempSync(join(tmpdir(), 'bot-'))) =>
  MissionBotOutbound.pipe(
    Effect.provide(
      layer({
        stateDir,
        settingsPath: '/release/mission/claude-settings.json',
        tokenFor: (host) =>
          host === 'github.com' || host === 'gitlab.example.com'
            ? Option.some(Redacted.make(TOKEN))
            : Option.none(),
        anyToken: () => true,
        giteaUrlFor: () => undefined,
        defaultHost: () => undefined,
        run,
      }),
    ),
  );

const github: ForgeRepository = { forge: 'github', host: 'github.com', owner: 'o', name: 'app' };
const gitlab: ForgeRepository = {
  forge: 'gitlab',
  host: 'gitlab.example.com',
  owner: 'group/sub',
  name: 'app',
};
const project = 'projects/group%2Fsub%2Fapp';

describe('the mission bot on GitHub', () => {
  it.effect('reads its rights with gh and its own token, never the owner login', () =>
    Effect.gen(function* () {
      const cli = fakeCli((_method, path) =>
        path === 'repos/o/app'
          ? { status: 200, body: { permissions: { push: true, triage: true } } }
          : { status: 404, body: {} },
      );
      const missions = yield* bot(cli.run);

      expect(yield* missions.facts(github)).toEqual({
        _tag: 'Read',
        canPush: true,
        canWriteIssues: true,
      });
      expect(yield* missions.facts({ ...github, name: 'gone' })).toEqual({
        _tag: 'Read',
        canPush: false,
        canWriteIssues: false,
      });
      expect(cli.calls[0]).toMatchObject({
        program: 'gh',
        host: 'github.com',
        env: { GH_TOKEN: TOKEN, GH_ENTERPRISE_TOKEN: TOKEN, GH_HOST: 'github.com' },
      });
    }),
  );

  it.effect('sets a lane by name: removes the other, creates the missing label, adds it', () =>
    Effect.gen(function* () {
      const cli = fakeCli((method, path) =>
        method === 'GET' && path.startsWith('repos/o/app/labels')
          ? { status: 200, body: [{ name: 'mission:full-flight' }, { name: 'bug' }] }
          : { status: method === 'DELETE' ? 204 : 201, body: {} },
      );
      yield* (yield* bot(cli.run)).setLane(github, 7, 'hop');

      expect(
        cli.calls
          .filter((call) => call.method !== 'GET')
          .map((call) => [call.method, call.path, call.body]),
      ).toEqual([
        ['DELETE', 'repos/o/app/issues/7/labels/mission%3Afull-flight', undefined],
        ['POST', 'repos/o/app/labels', expect.objectContaining({ name: 'mission:hop' })],
        ['POST', 'repos/o/app/issues/7/labels', { labels: ['mission:hop'] }],
      ]);
      const created = cli.calls[2]?.body;
      expect(created).toMatchObject({ color: expect.not.stringContaining('#') });
    }),
  );

  it.effect('comments, opens and closes issues', () =>
    Effect.gen(function* () {
      const cli = fakeCli((method, path) =>
        method === 'POST' && path === 'repos/o/app/issues'
          ? { status: 201, body: { number: 41 } }
          : { status: 201, body: {} },
      );
      const missions = yield* bot(cli.run);
      expect(yield* missions.openIssue(github, { title: 'Fix it', body: 'Output.' })).toBe(41);
      yield* missions.closeIssue(github, 41, 'Resumed by the owner.');

      expect(cli.calls.map((call) => [call.method, call.path, call.body])).toEqual([
        ['POST', 'repos/o/app/issues', { title: 'Fix it', body: 'Output.' }],
        ['POST', 'repos/o/app/issues/41/comments', { body: 'Resumed by the owner.' }],
        ['PATCH', 'repos/o/app/issues/41', { state: 'closed' }],
      ]);
    }),
  );

  it.effect('tags a commit as a ref, accepts it on the same commit, refuses another', () =>
    Effect.gen(function* () {
      const fresh = fakeCli(() => ({ status: 201, body: {} }));
      yield* (yield* bot(fresh.run)).pushTag(github, 'app-v1.0.0', 'abc');
      expect(fresh.calls[0]).toMatchObject({
        method: 'POST',
        path: 'repos/o/app/git/refs',
        body: { ref: 'refs/tags/app-v1.0.0', sha: 'abc' },
      });

      const exists = fakeCli((method, path) => {
        if (method === 'POST')
          return { status: 422, body: { message: 'Reference already exists' } };
        if (path === 'repos/o/app/git/ref/tags/app-v1.0.0') {
          return { status: 200, body: { object: { sha: 'tagobject', type: 'tag' } } };
        }
        if (path === 'repos/o/app/git/tags/tagobject') {
          return { status: 200, body: { object: { sha: 'abc' } } };
        }
        return { status: 404, body: {} };
      });
      const again = yield* bot(exists.run);
      yield* again.pushTag(github, 'app-v1.0.0', 'abc');
      const other = yield* again.pushTag(github, 'app-v1.0.0', 'def').pipe(Effect.flip);
      expect(other.reason).toBe('The tag app-v1.0.0 exists already on another commit.');
    }),
  );

  it.effect("pushes to the planet's own origin with GitHub's no-reply address", () =>
    Effect.gen(function* () {
      const cli = fakeCli((_method, path) =>
        path === 'user'
          ? { status: 200, body: { id: 42, login: 'pocket-bot', email: null } }
          : { status: 404, body: {} },
      );
      const env = gitEnvironment(process.env);
      const repo = mkdtempSync(join(tmpdir(), 'bot-gh-'));
      const git = (...args: ReadonlyArray<string>) =>
        execFileSync('git', [...args], { cwd: repo, env, encoding: 'utf8' }).trim();
      git('init', '-q');
      const stateDir = mkdtempSync(join(tmpdir(), 'bot-state-'));

      yield* (yield* bot(cli.run, stateDir)).prepareWorktree(repo, github);

      expect(git('config', 'user.email')).toBe('42+pocket-bot@users.noreply.github.com');
      expect(git('config', 'remote.origin.pushurl')).toBe('https://github.com/o/app.git');
      expect(git('config', '--get', 'credential.https://github.com.helper')).toContain(
        join(stateDir, 'mission', 'credentials', 'github.com'),
      );
      expect(cli.calls.some((call) => call.args.some((arg) => arg.includes(TOKEN)))).toBe(false);
    }),
  );
});

describe('the mission bot on GitLab', () => {
  it.effect('reads its rights by access level, on a project in a nested group', () =>
    Effect.gen(function* () {
      const cli = fakeCli((_method, path) =>
        path === project
          ? {
              status: 200,
              body: {
                permissions: { project_access: null, group_access: { access_level: 30 } },
              },
            }
          : { status: 404, body: {} },
      );
      expect(yield* (yield* bot(cli.run)).facts(gitlab)).toEqual({
        _tag: 'Read',
        canPush: true,
        canWriteIssues: true,
      });
      expect(cli.calls[0]).toMatchObject({
        program: 'glab',
        host: 'gitlab.example.com',
        env: { GITLAB_TOKEN: TOKEN, GITLAB_HOST: 'gitlab.example.com' },
      });

      const reporter = fakeCli(() => ({
        status: 200,
        body: { permissions: { project_access: { access_level: 20 } } },
      }));
      expect(yield* (yield* bot(reporter.run)).facts(gitlab)).toEqual({
        _tag: 'Read',
        canPush: false,
        canWriteIssues: true,
      });
    }),
  );

  it.effect('marks an issue in progress by name, comments, and closes it', () =>
    Effect.gen(function* () {
      const cli = fakeCli((method, path) =>
        method === 'GET' && path.startsWith(`${project}/labels`)
          ? { status: 200, body: [{ name: 'status/in-progress' }] }
          : { status: 200, body: {} },
      );
      const missions = yield* bot(cli.run);
      yield* missions.markInProgress(gitlab, 7);
      yield* missions.unmarkInProgress(gitlab, 7);
      yield* missions.closeIssue(gitlab, 7, 'Done.');

      expect(
        cli.calls
          .filter((call) => call.method !== 'GET')
          .map((call) => [call.method, call.path, call.body]),
      ).toEqual([
        ['PUT', `${project}/issues/7`, { add_labels: 'status/in-progress' }],
        ['PUT', `${project}/issues/7`, { remove_labels: 'status/in-progress' }],
        ['POST', `${project}/issues/7/notes`, { body: 'Done.' }],
        ['PUT', `${project}/issues/7`, { state_event: 'close' }],
      ]);
    }),
  );

  it.effect('opens an issue with its description, and tags a commit', () =>
    Effect.gen(function* () {
      const cli = fakeCli((method, path) =>
        method === 'POST' && path === `${project}/issues`
          ? { status: 201, body: { iid: 12 } }
          : { status: 201, body: {} },
      );
      const missions = yield* bot(cli.run);
      expect(yield* missions.openIssue(gitlab, { title: 'Fix it', body: 'Output.' })).toBe(12);
      yield* missions.pushTag(gitlab, 'app-v1.0.0', 'abc');

      expect(cli.calls.map((call) => [call.method, call.path, call.body])).toEqual([
        ['POST', `${project}/issues`, { title: 'Fix it', description: 'Output.' }],
        [
          'POST',
          `${project}/repository/tags`,
          expect.objectContaining({ tag_name: 'app-v1.0.0', ref: 'abc' }),
        ],
      ]);
    }),
  );

  it.effect("pushes to the project's own path with GitLab's no-reply address", () =>
    Effect.gen(function* () {
      const cli = fakeCli((_method, path) =>
        path === 'user'
          ? { status: 200, body: { id: 7, username: 'pocket-bot', commit_email: '' } }
          : { status: 404, body: {} },
      );
      const env = gitEnvironment(process.env);
      const repo = mkdtempSync(join(tmpdir(), 'bot-gl-'));
      const git = (...args: ReadonlyArray<string>) =>
        execFileSync('git', [...args], { cwd: repo, env, encoding: 'utf8' }).trim();
      git('init', '-q');

      yield* (yield* bot(cli.run)).prepareWorktree(repo, gitlab);

      expect(git('config', 'user.email')).toBe('7-pocket-bot@users.noreply.gitlab.example.com');
      expect(git('config', 'remote.origin.pushurl')).toBe(
        'https://gitlab.example.com/group/sub/app.git',
      );
      expect(git('config', 'pocket-comms.forge')).toBe('gitlab');
    }),
  );

  it.effect('names the host when it has no bot token', () =>
    Effect.gen(function* () {
      const cli = fakeCli(() => ({ status: 200, body: {} }));
      const missions = yield* bot(cli.run);
      const elsewhere = { ...gitlab, host: 'gitlab.com' };
      expect(missions.configuredFor(elsewhere)).toBe(false);
      expect(yield* missions.facts(elsewhere)).toEqual({ _tag: 'NoToken', host: 'gitlab.com' });
      expect(cli.calls).toEqual([]);
    }),
  );
});
