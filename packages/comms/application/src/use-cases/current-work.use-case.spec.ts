import { describe, expect, it } from '@effect/vitest';
import type { Issue, Mission, PullRequestRef } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { AgentNotFoundError } from '../errors.js';
import { CurrentWorkInbound } from '../ports/current-work.inbound.port.js';
import { fakeAgent, fakeLayer, FakeState, pullRequestKey } from '../testing/fakes.js';

const layer = () => CurrentWorkInbound.layer.pipe(Layer.provideMerge(fakeLayer()));

const issue = (number: number, title: string): Issue => ({
  number,
  title,
  body: '',
  labels: [],
  updatedAt: 0,
  url: `http://gitea.test/owner/app/issues/${number}`,
  state: 'open',
  pull: false,
});

const pr: PullRequestRef = {
  forge: 'gitea',
  host: 'gitea',
  owner: 'owner',
  name: 'app',
  number: 9,
};

const mission: Mission = {
  id: 'm1',
  planet: 'app',
  repository: { forge: 'gitea', host: 'gitea', owner: 'owner', name: 'app' },
  issue: { number: 212, title: 'Show the PRs', url: 'http://gitea.test/owner/app/issues/212' },
  lane: 'full-flight',
  state: 'working',
  sentAt: 1,
  agent: 'kirk',
};

/** `kirk` works in the linked worktree `feature` of `app` (workspace w2) on `branch`. */
const arrange = (branch: string) =>
  Effect.gen(function* () {
    const state = yield* FakeState;
    state.worktrees.set('app', [
      { path: '/work/app', branch: 'master' },
      { path: '/worktrees/feature', branch },
    ]);
    state.agents = [
      fakeAgent({ paneId: 'w2:p1', name: 'kirk', session: 'session-1', workspaceId: 'w2' }),
    ];
    return state;
  });

const find = (ref: string) => CurrentWorkInbound.use((inbound) => inbound.find(ref));

describe('CurrentWorkInbound.find', () => {
  it.effect('gives the mission’s issue and the attached pull requests', () =>
    Effect.gen(function* () {
      const state = yield* arrange('feat/251-prs-in-herdr');
      state.missions = { missions: [mission], seenAt: 0 };
      state.pullRequests.set(pullRequestKey(pr), {
        title: 'feat: card',
        state: 'open',
        url: 'http://gitea.test/owner/app/pulls/9',
        diff: undefined,
        files: [],
      });
      state.attachedLists = {
        'session-1': [{ ...pr, url: 'http://gitea.test/owner/app/pulls/9', attachedAt: 1 }],
      };

      expect(yield* find('kirk')).toEqual({
        issue: {
          number: 212,
          url: 'http://gitea.test/owner/app/issues/212',
          source: 'mission',
          title: 'Show the PRs',
        },
        pullRequests: [
          {
            ...pr,
            url: 'http://gitea.test/owner/app/pulls/9',
            title: 'feat: card',
            state: 'open',
          },
        ],
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('reads the issue of the branch name from the planet’s forge', () =>
    Effect.gen(function* () {
      const state = yield* arrange('feat/251-prs-in-herdr');
      state.issues.set('owner/app', [issue(251, 'PRs in Herdr')]);

      expect(yield* find('kirk')).toEqual({
        issue: {
          number: 251,
          url: 'http://gitea.test/owner/app/issues/251',
          source: 'branch',
          title: 'PRs in Herdr',
        },
        pullRequests: [],
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('keeps the number and the page without a title when the forge cannot read it', () =>
    Effect.gen(function* () {
      yield* arrange('feat/251-prs-in-herdr');

      expect((yield* find('kirk')).issue).toEqual({
        number: 251,
        url: 'http://gitea.test/owner/app/issues/251',
        source: 'branch',
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('keeps the number and the page when the forge fails', () =>
    Effect.gen(function* () {
      const state = yield* arrange('feat/251-prs-in-herdr');
      state.issues.set('owner/app', [issue(251, 'PRs in Herdr')]);
      state.giteaFailure = 'down';

      expect((yield* find('kirk')).issue?.title).toBeUndefined();
      expect((yield* find('kirk')).issue?.number).toBe(251);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('has no issue when the branch carries no number', () =>
    Effect.gen(function* () {
      yield* arrange('feat/prs-in-herdr');

      expect(yield* find('kirk')).toEqual({ pullRequests: [] });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('has no issue and no pull requests for an agent in a primary checkout', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.agents = [fakeAgent({ paneId: 'w1:p1', name: 'spock' })];

      expect(yield* find('spock')).toEqual({ pullRequests: [] });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('refuses an unknown agent', () =>
    Effect.gen(function* () {
      yield* arrange('feat/251-prs-in-herdr');

      expect(yield* Effect.flip(find('nobody'))).toBeInstanceOf(AgentNotFoundError);
    }).pipe(Effect.provide(layer())),
  );
});
