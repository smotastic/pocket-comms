import { describe, expect, it } from '@effect/vitest';
import { ForgeNotReachableError } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import type { CliAnswer, CliRunner } from './cli.js';
import { makeDetection } from './detect.js';
import { makeForge, teaLoginOf } from './layer.js';

const answer = (stdout: string, stderr = ''): CliAnswer => ({
  code: 0,
  stdout: Buffer.from(stdout),
  stderr,
  missing: false,
});
const missing: CliAnswer = { code: 1, stdout: Buffer.from(''), stderr: '', missing: true };

const LOCAL = { name: 'local', url: 'http://localhost:3000', user: 'smotastic' };
const SERVED = { name: 'work', url: 'https://git.work.test/gitea/', user: 'me' };
const GH = JSON.stringify({
  hosts: { 'github.com': [{ state: 'success', active: true, login: 'octo' }] },
});

/**
 * A machine whose tea has these logins, whose gh is logged in to github.com and whose glab is
 * logged in to gitlab.work.test.
 */
const machine = (logins: ReadonlyArray<typeof LOCAL>) => {
  const calls: Array<ReadonlyArray<string>> = [];
  const run: CliRunner = (program, args) =>
    Effect.sync(() => {
      calls.push([program, ...args]);
      if (program === 'tea' && args[0] === 'logins') return answer(JSON.stringify(logins));
      if (program === 'tea') return answer('{"default_branch":"master"}', 'HTTP/1.1 200 OK\n');
      if (program === 'gh' && args[0] === 'auth') return answer(GH);
      if (program === 'gh') return answer('HTTP/2.0 200 OK\r\n\r\n{"default_branch":"main"}');
      if (program === 'glab' && args[0] === 'auth') {
        return answer('', 'gitlab.work.test\n  ✓ Logged in to gitlab.work.test as me\n');
      }
      if (program === 'glab') return answer('HTTP/1.1 200 OK\n\n{"default_branch":"trunk"}');
      if (program === 'ssh')
        return answer(`hostname ${args[1] === 'gitea' ? 'localhost' : args[1]}\n`);
      return missing;
    });
  return { run, calls };
};

const forgeOf = (logins: ReadonlyArray<typeof LOCAL>) =>
  Effect.gen(function* () {
    const { run, calls } = machine(logins);
    const detection = yield* makeDetection({ run });
    return { forge: makeForge({ detection, run }), calls };
  });

describe('the forge of every planet', () => {
  it.effect('finds a Gitea, a GitHub and a GitLab planet', () =>
    Effect.gen(function* () {
      const { forge } = yield* forgeOf([LOCAL]);

      expect(yield* forge.repositoryOf('gitea:smotastic/pocket-comms.git')).toMatchObject({
        _tag: 'Found',
        repository: { forge: 'gitea', host: 'localhost', owner: 'smotastic' },
      });
      expect(yield* forge.repositoryOf('git@github.com:octo/app.git')).toMatchObject({
        _tag: 'Found',
        repository: { forge: 'github', host: 'github.com', owner: 'octo', name: 'app' },
        user: 'octo',
      });
      expect(yield* forge.repositoryOf('https://gitlab.work.test/team/app.git')).toMatchObject({
        _tag: 'Found',
        repository: { forge: 'gitlab', host: 'gitlab.work.test', owner: 'team', name: 'app' },
        user: 'me',
      });
    }),
  );

  it.effect('reads a Gitea repository through the tea login of its host', () =>
    Effect.gen(function* () {
      const { forge, calls } = yield* forgeOf([LOCAL]);
      const repository = { forge: 'gitea', host: 'localhost', owner: 'a', name: 'b' } as const;

      expect(yield* forge.defaultBranch(repository)).toMatchObject({ value: 'master' });
      expect(calls.at(-1)).toEqual([
        'tea',
        'api',
        '--login',
        'local',
        '--include',
        '--method',
        'GET',
        '/repos/a/b',
      ]);
    }),
  );

  it.effect('reads GitHub through gh and GitLab through glab, on the host of the repository', () =>
    Effect.gen(function* () {
      const { forge, calls } = yield* forgeOf([LOCAL]);

      expect(
        yield* forge.defaultBranch({ forge: 'github', host: 'github.com', owner: 'a', name: 'b' }),
      ).toMatchObject({ value: 'main' });
      expect(calls.at(-1)).toEqual([
        'gh',
        'api',
        '--hostname',
        'github.com',
        '--include',
        '--method',
        'GET',
        'repos/a/b',
      ]);
      expect(
        yield* forge.defaultBranch({
          forge: 'gitlab',
          host: 'gitlab.work.test',
          owner: 'team',
          name: 'app',
        }),
      ).toMatchObject({ value: 'trunk' });
      expect(calls.at(-1)).toEqual([
        'glab',
        'api',
        '--hostname',
        'gitlab.work.test',
        '--include',
        '--method',
        'GET',
        'projects/team%2Fapp',
      ]);
    }),
  );

  it.effect('reads releases and their assets from Gitea only (spec 071)', () =>
    Effect.gen(function* () {
      const { forge, calls } = yield* forgeOf([LOCAL]);
      const github = { forge: 'github', host: 'github.com', owner: 'a', name: 'b' } as const;
      const gitlab = { forge: 'gitlab', host: 'gitlab.work.test', owner: 'a', name: 'b' } as const;
      calls.length = 0;

      expect(yield* forge.releases(github)).toEqual([]);
      expect(yield* forge.releases(gitlab)).toEqual([]);
      expect(Option.isNone(yield* forge.releaseAsset(github, 'v1', 'a.bin', 10))).toBe(true);
      expect(Option.isNone(yield* forge.releaseAsset(gitlab, 'v1', 'a.bin', 10))).toBe(true);
      expect(calls).toEqual([]);

      const asset = yield* forge.releaseAsset(
        { forge: 'gitea', host: 'localhost', owner: 'a', name: 'b' },
        'v1',
        'a.bin',
        100,
      );
      expect(Option.isSome(asset)).toBe(true);
      expect(calls.at(-1)).toEqual([
        'tea',
        'api',
        '--login',
        'local',
        '--include',
        '--method',
        'GET',
        'http://localhost:3000/a/b/releases/download/v1/a.bin',
      ]);
    }),
  );

  it.effect('says when a CLI has no login for the host', () =>
    Effect.gen(function* () {
      const { forge } = yield* forgeOf([LOCAL]);

      expect(
        yield* forge
          .openIssues({ forge: 'github', host: 'ghe.work.test', owner: 'a', name: 'b' })
          .pipe(Effect.flip),
      ).toEqual(
        new ForgeNotReachableError({
          reason: 'gh has no login for ghe.work.test; log in with gh first.',
        }),
      );
      expect(
        yield* forge
          .openIssues({ forge: 'gitea', host: 'other.test', owner: 'a', name: 'b' })
          .pipe(Effect.flip),
      ).toEqual(new ForgeNotReachableError({ reason: 'tea has no login for other.test.' }));
    }),
  );

  it.effect(
    'names the pull request of a page on a tea host, below the path Gitea is served at',
    () =>
      Effect.gen(function* () {
        const { forge } = yield* forgeOf([LOCAL, SERVED]);

        expect(
          yield* forge.pullRequestOf('http://LOCALHOST:3000/smotastic/pocket-comms/pulls/99'),
        ).toEqual({
          _tag: 'PullRequest',
          ref: {
            forge: 'gitea',
            host: 'localhost',
            owner: 'smotastic',
            name: 'pocket-comms',
            number: 99,
          },
        });
        expect(yield* forge.pullRequestOf('https://git.work.test/gitea/a/b/pulls/3/files')).toEqual(
          {
            _tag: 'PullRequest',
            ref: { forge: 'gitea', host: 'git.work.test', owner: 'a', name: 'b', number: 3 },
          },
        );
        expect(yield* forge.pullRequestOf('https://git.work.test/a/b/pulls/3')).toEqual({
          _tag: 'NotAPullRequest',
        });
        expect(yield* forge.pullRequestOf('https://github.com/a/b/pull/3/files')).toEqual({
          _tag: 'PullRequest',
          ref: { forge: 'github', host: 'github.com', owner: 'a', name: 'b', number: 3 },
        });
        expect(
          yield* forge.pullRequestOf('https://gitlab.work.test/team/app/-/merge_requests/12'),
        ).toEqual({
          _tag: 'PullRequest',
          ref: {
            forge: 'gitlab',
            host: 'gitlab.work.test',
            owner: 'team',
            name: 'app',
            number: 12,
          },
        });
        expect(
          yield* forge.pullRequestOf('https://gitlab.work.test/group/sub/app/-/merge_requests/5'),
        ).toMatchObject({ ref: { owner: 'group/sub', name: 'app', number: 5 } });
        expect(yield* forge.pullRequestOf('https://github.com/a/b/issues/3')).toEqual({
          _tag: 'NotAPullRequest',
        });
        expect(yield* forge.pullRequestOf('https://bitbucket.org/a/b/pull-requests/3')).toEqual({
          _tag: 'OtherHost',
        });
        expect(yield* forge.pullRequestOf('http://localhost:3000/a/b/issues/3')).toEqual({
          _tag: 'NotAPullRequest',
        });
        expect(yield* forge.pullRequestOf('not a url')).toEqual({ _tag: 'NotAPullRequest' });
        expect(yield* forge.pullRequestOf('ftp://localhost:3000/a/b/pulls/3')).toEqual({
          _tag: 'NotAPullRequest',
        });
      }),
  );

  it.effect('reads the logins again on refresh', () =>
    Effect.gen(function* () {
      const { forge, calls } = yield* forgeOf([LOCAL]);
      const loginReads = () => calls.filter((call) => call[1] === 'logins').length;

      yield* forge.repositoryOf('gitea:a/b.git');
      yield* forge.repositoryOf('gitea:a/b.git');
      expect(loginReads()).toBe(1);
      yield* forge.refresh;
      yield* forge.repositoryOf('gitea:a/b.git');
      expect(loginReads()).toBe(2);
    }),
  );
});

describe('the tea login of a host', () => {
  const local = { ...LOCAL, host: 'localhost' };
  const work = { ...SERVED, host: 'git.work.test' };

  it.effect('takes the only login for a repository stored before its host was known', () =>
    Effect.gen(function* () {
      expect(yield* teaLoginOf('', [local])).toEqual(local);
      expect(yield* teaLoginOf('', [local, work]).pipe(Effect.flip)).toEqual(
        new ForgeNotReachableError({
          reason:
            "This was stored before Pocket Comms knew its forge's host, and tea has 2 logins.",
        }),
      );
      expect(yield* teaLoginOf('git.work.test', [local, work])).toEqual(work);
    }),
  );
});
