import { describe, expect, it } from '@effect/vitest';
import { GiteaOutbound } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Option from 'effect/Option';
import { layerNone } from './none.js';

const repository = { owner: 'smotastic', name: 'pocket-comms' };

describe('Gitea.layerNone', () => {
  it.effect('knows no repository, whatever the remote', () =>
    Effect.gen(function* () {
      const gitea = yield* GiteaOutbound;

      for (const remote of [
        'http://localhost:3000/smotastic/pocket-comms.git',
        'gitea:smotastic/pocket-comms.git',
        'git@github.com:someone/app.git',
      ]) {
        expect(Option.isNone(gitea.repositoryOf(remote))).toBe(true);
      }
    }).pipe(Effect.provide(layerNone)),
  );

  it.effect('answers every call as a Gitea that is not configured', () =>
    Effect.gen(function* () {
      const gitea = yield* GiteaOutbound;
      const calls: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
        gitea.defaultBranch(repository),
        gitea.openIssues(repository),
        gitea.issue(repository, 1),
        gitea.createIssue(repository, { title: 'T', body: 'B' }),
        gitea.pullRequest({ ...repository, number: 1 }),
      ];

      for (const call of calls) {
        const exit = yield* Effect.exit(call);
        expect(Exit.isFailure(exit)).toBe(true);
        expect(JSON.stringify(exit)).toContain('GiteaNotConfiguredError');
      }
    }).pipe(Effect.provide(layerNone)),
  );

  it.effect('reads every pull request address as one of another host', () =>
    Effect.gen(function* () {
      const gitea = yield* GiteaOutbound;

      expect(gitea.pullRequestOf('http://localhost:3000/smotastic/pocket-comms/pulls/1')).toEqual({
        _tag: 'OtherHost',
      });
      expect(gitea.pullRequestOf('not an address')).toEqual({ _tag: 'NotAPullRequest' });
    }).pipe(Effect.provide(layerNone)),
  );
});
