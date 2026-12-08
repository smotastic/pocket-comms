import { describe, expect, it } from '@effect/vitest';
import * as Effect from 'effect/Effect';
import type { CliAnswer, CliRunner } from './cli.js';
import { makeDetection } from './detect.js';

const answer = (stdout: string, extra: Partial<CliAnswer> = {}): CliAnswer => ({
  code: 0,
  stdout: Buffer.from(stdout),
  stderr: '',
  missing: false,
  ...extra,
});
const missing: CliAnswer = { code: 1, stdout: Buffer.from(''), stderr: '', missing: true };

const TEA = JSON.stringify([
  { name: 'local', url: 'http://localhost:3000', user: 'smotastic', default: 'false' },
]);
const GH = JSON.stringify({
  hosts: {
    'github.com': [{ state: 'success', active: true, host: 'github.com', login: 'octo' }],
    'ghe.work': [{ state: 'error', active: true, host: 'ghe.work', login: 'gone' }],
  },
});
const GLAB =
  'gitlab.example\n  ✓ Logged in to gitlab.example as lab (/home/me/.config/glab-cli/config.yml)\n';

/** A fake runner that answers per program and counts the calls. */
const fake = (answers: Record<string, CliAnswer>) => {
  const calls: Array<string> = [];
  const run: CliRunner = (program, args) =>
    Effect.sync(() => {
      calls.push(`${program} ${args.join(' ')}`);
      if (program === 'ssh')
        return answer(
          args[1] === 'gitea' ? 'user git\nhostname LocalHost\n' : `hostname ${args[1]}\n`,
        );
      return answers[program] ?? missing;
    });
  return { run, calls };
};

describe('the forge detection', () => {
  it.effect('reads the logins of tea, gh and glab once, and skips a host gh cannot use', () =>
    Effect.gen(function* () {
      const { run, calls } = fake({
        tea: answer(TEA),
        gh: answer(GH, { code: 1 }),
        glab: answer('', { stderr: GLAB }),
      });
      const detection = yield* makeDetection({ run });
      const logins = yield* detection.logins;
      expect(logins).toEqual({
        tea: {
          installed: true,
          logins: [
            { name: 'local', url: 'http://localhost:3000', host: 'localhost', user: 'smotastic' },
          ],
        },
        gh: { installed: true, hosts: [{ host: 'github.com', user: 'octo' }] },
        glab: { installed: true, hosts: [{ host: 'gitlab.example', user: 'lab' }] },
      });
      yield* detection.logins;
      expect(calls.filter((call) => !call.startsWith('ssh'))).toHaveLength(3);
      yield* detection.refresh;
      yield* detection.logins;
      expect(calls.filter((call) => !call.startsWith('ssh'))).toHaveLength(6);
    }),
  );

  it.effect('says which CLIs are not installed', () =>
    Effect.gen(function* () {
      const detection = yield* makeDetection({ run: fake({}).run });
      expect(yield* detection.logins).toEqual({
        tea: { installed: false, logins: [] },
        gh: { installed: false, hosts: [] },
        glab: { installed: false, hosts: [] },
      });
    }),
  );

  it.effect('finds the forge of an ssh alias by its real host name, and of an https remote', () =>
    Effect.gen(function* () {
      const detection = yield* makeDetection({
        run: fake({ tea: answer(TEA), gh: answer(GH) }).run,
      });
      expect(yield* detection.find('gitea:smotastic/pocket-comms.git')).toEqual({
        _tag: 'Found',
        repository: {
          forge: 'gitea',
          host: 'localhost',
          owner: 'smotastic',
          name: 'pocket-comms',
          url: 'http://localhost:3000/smotastic/pocket-comms',
        },
        user: 'smotastic',
      });
      expect(yield* detection.find('https://github.com/octo/app.git')).toEqual({
        _tag: 'Found',
        repository: {
          forge: 'github',
          host: 'github.com',
          owner: 'octo',
          name: 'app',
          url: 'https://github.com/octo/app',
        },
        user: 'octo',
      });
    }),
  );

  it.effect('names a GitLab project by its whole namespace, with its nested groups', () =>
    Effect.gen(function* () {
      const detection = yield* makeDetection({ run: fake({ glab: answer(GLAB) }).run });
      expect(yield* detection.find('git@gitlab.example:group/sub/app.git')).toEqual({
        _tag: 'Found',
        repository: {
          forge: 'gitlab',
          host: 'gitlab.example',
          owner: 'group/sub',
          name: 'app',
          url: 'https://gitlab.example/group/sub/app',
        },
        user: 'lab',
      });
    }),
  );

  it.effect('says why a remote has no forge', () =>
    Effect.gen(function* () {
      const detection = yield* makeDetection({ run: fake({}).run });
      expect(yield* detection.find('/local/path')).toEqual({
        _tag: 'NoForge',
        host: undefined,
        reason: 'not-a-repository',
        message: undefined,
      });
      expect(yield* detection.find('git@gitlab.com:a/b.git')).toMatchObject({
        _tag: 'NoForge',
        host: 'gitlab.com',
        reason: 'cli-missing',
      });
    }),
  );

  it.effect('reads the ssh host of an alias once until a refresh', () =>
    Effect.gen(function* () {
      const { run, calls } = fake({ tea: answer(TEA) });
      const detection = yield* makeDetection({ run });
      yield* detection.find('gitea:a/b.git');
      yield* detection.find('gitea:a/c.git');
      expect(calls.filter((call) => call.startsWith('ssh'))).toEqual(['ssh -G gitea']);
    }),
  );
});
