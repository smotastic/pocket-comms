import { describe, expect, it } from '@effect/vitest';
import { issueTask, MAX_ADDITIONAL_INFORMATION } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { ImplementIssueInput } from '../dto/issue.dto.js';
import {
  ForgeNotReachableError,
  ForgeUnavailableError,
  IssueClosedError,
  IssueNotFoundError,
  NoForgeError,
  PlanetNotFoundError,
} from '../errors.js';
import { IssuesInbound } from '../ports/issues.inbound.port.js';
import { fakeAgent, fakeIssue, fakeLayer, FakeState } from '../testing/fakes.js';

const layer = () => IssuesInbound.layer.pipe(Layer.provideMerge(fakeLayer()));

const issues = (planet = 'app') => IssuesInbound.use((inbound) => inbound.issues(planet));

const implement = (input: Partial<ImplementIssueInput> = {}) =>
  IssuesInbound.use((inbound) =>
    inbound.implement({ planet: 'app', number: 8, branch: 'feat/8-issue-list', ...input }),
  );

const close = (number = 8, planet = 'app') =>
  IssuesInbound.use((inbound) => inbound.close({ planet, number }));

describe('IssuesInbound.issues', () => {
  it.effect('lists the open issues, newest activity first, with their suggested branch', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [
        fakeIssue({ number: 3, title: 'Login breaks', labels: ['bug', 'ui'], updatedAt: 100 }),
        fakeIssue({ number: 4, title: 'A pull request', updatedAt: 300, pull: true }),
        fakeIssue({ number: 5, title: 'feat: dark mode', updatedAt: 200 }),
      ]);

      const list = yield* issues();

      expect(list).toEqual({
        _tag: 'Listed',
        repository: {
          forge: 'gitea',
          owner: 'owner',
          name: 'app',
          url: 'http://gitea.test/owner/app',
        },
        issues: [
          {
            number: 5,
            title: 'feat: dark mode',
            labels: [],
            updatedAt: 200,
            url: 'http://gitea.test/owner/app/issues/5',
            branch: 'feat/5-dark-mode',
            work: [],
            inProgress: false,
          },
          {
            number: 3,
            title: 'Login breaks',
            labels: ['bug', 'ui'],
            updatedAt: 100,
            url: 'http://gitea.test/owner/app/issues/3',
            branch: 'fix/3-login-breaks',
            work: [],
            inProgress: false,
          },
        ],
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('shows the worktrees on an issue branch and the live agents in them', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8 })]);
      state.worktrees.set('app', [
        { path: '/work/app', branch: 'master' },
        { path: '/worktrees/feat-8-list', branch: 'feat/8-list' },
        { path: '/worktrees/fix-8-old', branch: 'fix/8-old' },
      ]);
      state.agents = [
        fakeAgent({ paneId: 'w9:p1', name: 'feat-8-list', cwd: '/worktrees/feat-8-list' }),
        fakeAgent({ paneId: 'w1:p1', name: 'other', cwd: '/work/app' }),
      ];

      const list = yield* issues();

      expect(list._tag === 'Listed' && list.issues[0]?.work).toEqual([
        {
          branch: 'feat/8-list',
          agents: [{ ref: 'feat-8-list', status: 'idle' }],
          recovery: 'send-issue-task',
        },
        { branch: 'fix/8-old', agents: [], recovery: 'start-agent' },
      ]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('marks an issue in progress by its label or a worktree on it', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [
        fakeIssue({ number: 7, labels: ['Status/In-Progress'], updatedAt: 3 }),
        fakeIssue({ number: 6, updatedAt: 2 }),
        fakeIssue({ number: 5, updatedAt: 1 }),
      ]);
      state.worktrees.set('app', [{ path: '/worktrees/feat-6-list', branch: 'feat/6-list' }]);

      const list = yield* issues();

      expect(
        list._tag === 'Listed' && list.issues.map(({ number, inProgress }) => [number, inProgress]),
      ).toEqual([
        [7, true],
        [6, true],
        [5, false],
      ]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('still lists the issues while Herdr is away', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8 })]);
      state.worktrees.set('app', [{ path: '/worktrees/feat-8-list', branch: 'feat/8-list' }]);
      state.available = false;

      const list = yield* issues();

      expect(list._tag === 'Listed' && list.issues[0]?.work).toEqual([
        { branch: 'feat/8-list', agents: [], recovery: 'start-agent' },
      ]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('reports a planet whose origin has no forge, with the fix, without asking it', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.origins.set('app', 'git@github.com:owner/app.git');

      expect(yield* issues()).toEqual({
        _tag: 'NoForge',
        reason: 'No forge CLI on this machine has a login for github.com.',
      });
      state.origins.delete('app');
      expect(yield* issues()).toEqual({ _tag: 'NoForge', reason: undefined });
      expect(state.giteaCalls).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('reports a forge CLI without a login, with its reason, without asking it', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.giteaConfigured = false;

      expect(yield* issues()).toEqual({
        _tag: 'ForgeNotReachable',
        reason: 'tea has no login for gitea.',
      });
      expect(state.giteaCalls).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('fails for a planet the app does not offer, without git', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;

      const error = yield* Effect.flip(issues('../etc'));

      expect(error).toEqual(new PlanetNotFoundError({ planet: '../etc' }));
      expect(state.gitCalls).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('fails for a repository below the root that is not a planet', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.registry = { planets: [] };

      const error = yield* Effect.flip(issues('app'));

      expect(error).toEqual(new PlanetNotFoundError({ planet: 'app' }));
      expect(state.giteaCalls).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('passes on why Gitea fails', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.giteaFailure = 'Gitea refused the token (401).';

      const error = yield* Effect.flip(issues());

      expect(error).toEqual(
        new ForgeUnavailableError({ reason: 'Gitea refused the token (401).' }),
      );
    }).pipe(Effect.provide(layer())),
  );
});

describe('IssuesInbound.issues and task starts', () => {
  const kept = {
    folder: '/worktrees/feat-8-list',
    planet: 'app',
    branch: 'feat/8-list',
    issue: 8,
    kind: 'claude' as const,
    agent: 'feat-8-list',
    prompt: 'The issue',
    delivery: 'not-sent' as const,
    reason: undefined,
    at: 1,
  };

  it.effect('offers to resume an agent whose task was not delivered', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8 })]);
      state.worktrees.set('app', [
        { path: '/work/app', branch: 'master' },
        { path: '/worktrees/feat-8-list', branch: 'feat/8-list' },
      ]);
      state.agents = [
        fakeAgent({ paneId: 'w9:p1', name: 'feat-8-list', cwd: '/worktrees/feat-8-list' }),
      ];
      state.taskStarts.set(kept.folder, kept);

      const list = yield* IssuesInbound.use((inbound) => inbound.issues('app'));

      expect(list._tag === 'Listed' && list.issues[0]?.work[0]?.recovery).toBe('resume');
    }).pipe(Effect.provide(layer())),
  );

  it.effect("forgets a start whose worktree git no longer lists, and keeps another planet's", () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8 })]);
      state.worktrees.set('app', [{ path: '/work/app', branch: 'master' }]);
      state.taskStarts.set(kept.folder, kept);
      state.taskStarts.set('/worktrees/other', {
        ...kept,
        folder: '/worktrees/other',
        planet: 'other',
      });

      yield* IssuesInbound.use((inbound) => inbound.issues('app'));

      expect([...state.taskStarts.keys()]).toEqual(['/worktrees/other']);
    }).pipe(Effect.provide(layer())),
  );
});

describe('IssuesInbound.implement', () => {
  it.effect('creates the spec 005 task with Claude and the issue as its prompt', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      const issue = fakeIssue({ number: 8, title: 'feat: issue list', body: 'Show them.' });
      state.issues.set('owner/app', [issue]);

      const created = yield* implement();

      expect(created).toEqual({
        workspace: 'w-/worktrees/feat-8-issue-list',
        branch: 'feat/8-issue-list',
        path: '/worktrees/feat-8-issue-list',
        agent: { ref: 'feat-8-issue-list', started: true, prompted: true, note: undefined },
        markNote: undefined,
      });
      expect(state.giteaCalls).toEqual(['issue owner/app 8', 'markInProgress owner/app 8']);
      expect(state.issues.get('owner/app')?.[0]?.labels).toEqual(['status/in-progress']);
      expect(state.calls).toEqual([
        expect.objectContaining({
          method: 'openWorktree',
          params: expect.objectContaining({
            path: '/worktrees/feat-8-issue-list',
            label: 'feat: issue list',
          }),
        }),
        expect.objectContaining({ method: 'snapshot' }),
        expect.objectContaining({
          method: 'startAgent',
          params: expect.objectContaining({ kind: 'claude', name: 'feat-8-issue-list' }),
        }),
        { method: 'prompt', target: 'w-/worktrees/feat-8-issue-list:p1', params: issueTask(issue) },
      ]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('keeps the start of an issue whose agent did not get its task, with the issue', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      const issue = fakeIssue({ number: 8, title: 'feat: issue list', body: 'Show them.' });
      state.issues.set('owner/app', [issue]);
      state.started = { status: 'blocked', ready: false };

      yield* implement({ additionalInformation: 'Use the kit.' });

      expect(state.taskStarts.get('/worktrees/feat-8-issue-list')).toMatchObject({
        issue: 8,
        kind: 'claude',
        delivery: 'not-sent',
        prompt: issueTask(issue, 'Use the kit.'),
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('does not mark an issue that has the label already', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8, labels: ['STATUS/IN-PROGRESS'] })]);

      const created = yield* implement();

      expect(created.markNote).toBeUndefined();
      expect(state.giteaCalls).toEqual(['issue owner/app 8']);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('starts the task when marking fails, and says why', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8 })]);
      state.giteaMarkFailure = 'Gitea refused the token (403).';

      const created = yield* implement();

      expect(created.agent?.started).toBe(true);
      expect(created.markNote).toBe(
        '#8 was not marked in progress: Gitea refused the token (403).',
      );
      expect(state.issues.get('owner/app')?.[0]?.labels).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('creates nothing for a closed issue', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8, state: 'closed' })]);

      const error = yield* Effect.flip(implement());

      expect(error).toEqual(new IssueClosedError({ number: 8 }));
      expect(state.gitCalls).toEqual(['originUrl app']);
      expect(state.calls).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('treats a pull request and an unknown number as no issue', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8, pull: true })]);

      expect(yield* Effect.flip(implement())).toEqual(new IssueNotFoundError({ number: 8 }));
      expect(yield* Effect.flip(implement({ number: 9 }))).toEqual(
        new IssueNotFoundError({ number: 9 }),
      );
      expect(state.calls).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('creates nothing without a forge login or a forge', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8 })]);
      state.giteaConfigured = false;

      expect(yield* Effect.flip(implement())).toEqual(
        new ForgeNotReachableError({ reason: 'tea has no login for gitea.' }),
      );
      state.origins.set('app', '/elsewhere/app');
      expect(yield* Effect.flip(implement())).toEqual(
        new NoForgeError({ planet: 'app', reason: undefined }),
      );
      expect(state.calls).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('keeps the spec 005 rules, such as the branch shape', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8 })]);

      const error = yield* Effect.flip(implement({ branch: 'Feature/8' }));

      expect(error._tag).toBe('InvalidInputError');
      expect(state.calls).toEqual([]);
      expect(state.giteaCalls).toEqual(['issue owner/app 8']);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('adds the additional information to the prompt', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      const issue = fakeIssue({ number: 8, title: 'feat: issue list', body: 'Show them.' });
      state.issues.set('owner/app', [issue]);

      yield* implement({ additionalInformation: '  Use the list.\r\n\r\nKeep it small.\n' });

      expect(state.calls.at(-1)).toEqual({
        method: 'prompt',
        target: 'w-/worktrees/feat-8-issue-list:p1',
        params: issueTask(issue, 'Use the list.\n\nKeep it small.'),
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('starts Claude on the chosen model', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8 })]);
      state.modelDefaults = { claude: 'opus' };

      yield* implement({ model: 'sonnet' });

      expect(state.calls.find((call) => call.method === 'startAgent')?.params).toMatchObject({
        kind: 'claude',
        args: ['--model', 'sonnet'],
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('creates and marks nothing for a model Claude does not offer', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8 })]);

      const error = yield* Effect.flip(implement({ model: 'openai/gpt-6-luna' }));

      expect(error._tag === 'InvalidInputError' && error.issues[0]?.field).toBe('model');
      expect(state.calls).toEqual([]);
      expect(state.giteaCalls).toEqual(['issue owner/app 8']);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('treats blank additional information as none', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      const issue = fakeIssue({ number: 8 });
      state.issues.set('owner/app', [issue]);

      yield* implement({ additionalInformation: ' \n ' });

      expect(state.calls.at(-1)?.params).toBe(issueTask(issue));
    }).pipe(Effect.provide(layer())),
  );

  it.effect('creates nothing for additional information over the limit, without Gitea', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8 })]);

      const error = yield* Effect.flip(
        implement({ additionalInformation: 'a'.repeat(MAX_ADDITIONAL_INFORMATION + 1) }),
      );

      expect(error._tag === 'InvalidInputError' && error.issues[0]?.field).toBe(
        'additionalInformation',
      );
      expect(state.calls).toEqual([]);
      expect(state.giteaCalls).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );
});

describe('IssuesInbound.close', () => {
  it.effect('reads the issue again and closes it in Gitea', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8 })]);

      yield* close();

      expect(state.giteaCalls).toEqual(['issue owner/app 8', 'closeIssue owner/app 8']);
      expect(state.issues.get('owner/app')?.[0]?.state).toBe('closed');
      expect(state.calls).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('succeeds for a closed issue without closing it again', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8, state: 'closed' })]);

      yield* close();

      expect(state.giteaCalls).toEqual(['issue owner/app 8']);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('treats a pull request and an unknown number as no issue and closes nothing', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8, pull: true })]);

      expect(yield* Effect.flip(close())).toEqual(new IssueNotFoundError({ number: 8 }));
      expect(yield* Effect.flip(close(9))).toEqual(new IssueNotFoundError({ number: 9 }));
      expect(state.giteaCalls).toEqual(['issue owner/app 8', 'issue owner/app 9']);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('closes nothing without a forge login or a forge', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8 })]);
      state.giteaConfigured = false;

      expect(yield* Effect.flip(close())).toEqual(
        new ForgeNotReachableError({ reason: 'tea has no login for gitea.' }),
      );
      state.origins.set('app', '/elsewhere/app');
      expect(yield* Effect.flip(close())).toEqual(
        new NoForgeError({ planet: 'app', reason: undefined }),
      );
      expect(state.giteaCalls).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('fails for a planet the app does not offer', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(close(8, 'nope'));

      expect(error).toEqual(new PlanetNotFoundError({ planet: 'nope' }));
    }).pipe(Effect.provide(layer())),
  );

  it.effect('passes on why Gitea fails', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.issues.set('owner/app', [fakeIssue({ number: 8 })]);
      state.giteaFailure = 'Gitea refused the token (403).';

      const error = yield* Effect.flip(close());

      expect(error).toEqual(
        new ForgeUnavailableError({ reason: 'Gitea refused the token (403).' }),
      );
    }).pipe(Effect.provide(layer())),
  );
});
