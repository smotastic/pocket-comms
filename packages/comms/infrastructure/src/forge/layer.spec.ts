import { describe, expect, it } from '@effect/vitest';
import { ForgeNotReachableError } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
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

/** A machine whose tea has these logins and whose gh is logged in to github.com. */
const machine = (logins: ReadonlyArray<typeof LOCAL>) => {
  const calls: Array<ReadonlyArray<string>> = [];
  const run: CliRunner = (program, args) =>
    Effect.sync(() => {
      calls.push([program, ...args]);
      if (program === 'tea' && args[0] === 'logins') return answer(JSON.stringify(logins));
      if (program === 'tea') return answer('{"default_branch":"master"}', 'HTTP/1.1 200 OK\n');
      if (program === 'gh') return answer(GH);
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
  it.effect('finds a Gitea planet, and keeps a GitHub one at manual for now', () =>
    Effect.gen(function* () {
      const { forge } = yield* forgeOf([LOCAL]);

      expect(yield* forge.repositoryOf('gitea:smotastic/pocket-comms.git')).toMatchObject({
        _tag: 'Found',
        repository: { forge: 'gitea', host: 'localhost', owner: 'smotastic' },
      });
      expect(yield* forge.repositoryOf('git@github.com:octo/app.git')).toEqual({
        _tag: 'NoForge',
        host: 'github.com',
        reason: 'not-supported-yet',
        message:
          'github.com is GitHub, which Pocket Comms does not reach yet; the planet stays at manual.',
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

  it.effect('says GitHub and GitLab are not reached yet, and a host tea has no login for', () =>
    Effect.gen(function* () {
      const { forge } = yield* forgeOf([LOCAL]);

      expect(
        yield* forge
          .openIssues({ forge: 'github', host: 'github.com', owner: 'a', name: 'b' })
          .pipe(Effect.flip),
      ).toEqual(new ForgeNotReachableError({ reason: 'Pocket Comms does not reach GitHub yet.' }));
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
        expect(yield* forge.pullRequestOf('https://github.com/a/b/pull/3')).toEqual({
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
