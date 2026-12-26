import { describe, expect, it } from 'vitest';
import {
  awaitingDeploy,
  failureWords,
  isDeployFailure,
  isFinished,
  isRunning,
  missionNeedsOwner,
  lastDeploy,
  unreleasedTags,
  pausingDeploy,
  planetWaitsForOwner,
  releaseOutcomes,
  reorderQueue,
  otherReleasesWords,
  liveTags,
  notLiveTags,
  keptWorktree,
  laneLabel,
  laneOfLabels,
  missionLog,
  missionPrompt,
  missionQueue,
  missionStep,
  modelChangeRefusal,
  newInLog,
  nextMission,
  pruneMissions,
  runningMission,
  sendRefusal,
  shippedIn,
  type Mission,
  type MissionDeploy,
  type MissionsFile,
} from './mission.js';

const DAY = 24 * 60 * 60 * 1000;

const mission = (overrides: Partial<Mission> = {}): Mission => ({
  id: 'm1',
  planet: 'pocket-home',
  repository: { forge: 'gitea', host: 'gitea', owner: 'smotastic', name: 'pocket-home' },
  issue: { number: 7, title: 'Fix the header', url: 'http://gitea/smotastic/pocket-home/issues/7' },
  lane: 'hop',
  state: 'queued',
  sentAt: 1_000,
  ...overrides,
});

const file = (...missions: ReadonlyArray<Mission>): MissionsFile => ({ missions, seenAt: 0 });

describe('missionNeedsOwner', () => {
  it('names a mission that waits on the owner, for a deploy, or that pauses its planet', () => {
    expect(missionNeedsOwner(mission({ state: 'waiting' }), false)).toBe(true);
    expect(missionNeedsOwner(mission({ state: 'awaiting-deploy' }), false)).toBe(true);
    expect(missionNeedsOwner(mission({ state: 'rolled-back' }), true)).toBe(true);
  });

  it('names no other mission, nor one that ships with the Deploy of another', () => {
    expect(missionNeedsOwner(mission({ state: 'awaiting-deploy', deployWith: 'm0' }), false)).toBe(
      false,
    );
    for (const state of ['queued', 'working', 'rolled-back', 'deployed', 'failed'] as const) {
      expect(missionNeedsOwner(mission({ state }), false)).toBe(false);
    }
  });
});

describe('lanes', () => {
  it('names each lane with its label, and reads one lane back', () => {
    expect(laneLabel('hop')).toBe('mission:hop');
    expect(laneLabel('full-flight')).toBe('mission:full-flight');
    expect(laneOfLabels(['bug', 'mission:full-flight'])).toBe('full-flight');
  });

  it('reads no lane from none, or from both', () => {
    expect(laneOfLabels(['bug'])).toBeUndefined();
    expect(laneOfLabels(['mission:hop', 'mission:full-flight'])).toBeUndefined();
  });
});

describe('sending', () => {
  const open = { number: 7, state: 'open' as const, pull: false };

  it('accepts an open issue without an unfinished mission', () => {
    expect(sendRefusal(file(), 'pocket-home', open)).toBeUndefined();
    expect(
      sendRefusal(file(mission({ state: 'aborted', finishedAt: 2 })), 'pocket-home', open),
    ).toBeUndefined();
  });

  it('refuses a closed issue, a pull request and an issue on a mission already', () => {
    expect(sendRefusal(file(), 'pocket-home', { ...open, state: 'closed' })).toBe('#7 is closed.');
    expect(sendRefusal(file(), 'pocket-home', { ...open, pull: true })).toBe(
      '#7 is a pull request, not an issue.',
    );
    expect(sendRefusal(file(mission()), 'pocket-home', open)).toBe(
      '#7 is on a mission already (queued).',
    );
    expect(sendRefusal(file(mission()), 'pocket-lens', open)).toBeUndefined();
  });
});

describe('the mission queue', () => {
  const older = mission({ id: 'a', sentAt: 1 });
  const newer = mission({ id: 'b', sentAt: 2, planet: 'pocket-lens' });

  it('runs first in, first out', () => {
    expect(missionQueue(file(newer, older)).map((each) => each.id)).toEqual(['a', 'b']);
    expect(nextMission(file(newer, older))?.id).toBe('a');
  });

  it('starts nothing while a mission runs or is lost', () => {
    expect(nextMission(file(newer, mission({ id: 'r', state: 'working' })))).toBeUndefined();
    expect(nextMission(file(newer, mission({ id: 'r', state: 'lost' })))).toBeUndefined();
    expect(runningMission(file(newer, mission({ id: 'r', state: 'lost' })))?.id).toBe('r');
  });

  it('starts the next one after a finished one', () => {
    expect(nextMission(file(newer, mission({ id: 'r', state: 'held', finishedAt: 3 })))?.id).toBe(
      'b',
    );
  });
});

describe('reordering the mission queue', () => {
  const a = mission({ id: 'a', sentAt: 1 });
  const b = mission({ id: 'b', sentAt: 2 });
  const c = mission({ id: 'c', sentAt: 3 });
  const running = mission({ id: 'r', state: 'working', sentAt: 0 });
  const ids = (from: MissionsFile | undefined) =>
    from === undefined ? undefined : missionQueue(from).map((each) => each.id);

  it('puts the missions in the chosen order and starts the first of them next', () => {
    const reordered = reorderQueue(file(a, b, c), ['c', 'a', 'b']);
    expect(ids(reordered)).toEqual(['c', 'a', 'b']);
    expect(reordered && nextMission(reordered)?.id).toBe('c');
    expect(reordered && ids(reorderQueue(reordered, ['b', 'c', 'a']))).toEqual(['b', 'c', 'a']);
  });

  it('keeps when each mission was sent, and every other mission as it is', () => {
    const reordered = reorderQueue(file(running, a, b), ['b', 'a']);
    expect(reordered?.missions.map((each) => each.sentAt)).toEqual([0, 1, 2]);
    expect(reordered?.missions[0]).toBe(running);
  });

  it('lets a mission sent afterwards wait last', () => {
    const reordered = reorderQueue(file(a, b), ['b', 'a']);
    const later = reordered && { ...reordered, missions: [c, ...reordered.missions] };
    expect(ids(later)).toEqual(['b', 'a', 'c']);
  });

  it('orders missions sent at the same moment', () => {
    const twin = mission({ id: 't', sentAt: 1 });
    expect(ids(reorderQueue(file(a, twin), ['t', 'a']))).toEqual(['t', 'a']);
  });

  it('refuses an order that is not of exactly the queued missions', () => {
    const queue = file(running, a, b);
    expect(reorderQueue(queue, ['a'])).toBeUndefined();
    expect(reorderQueue(queue, ['a', 'a'])).toBeUndefined();
    expect(reorderQueue(queue, ['a', 'r'])).toBeUndefined();
    expect(reorderQueue(queue, ['a', 'b', 'c'])).toBeUndefined();
  });
});

describe("a queued mission's model (spec 072)", () => {
  it('changes only while the mission waits in the mission queue for its agent', () => {
    expect(modelChangeRefusal(mission())).toBeUndefined();
    expect(modelChangeRefusal(mission({ state: 'working' }))).toBe('The mission has started.');
    expect(modelChangeRefusal(mission({ state: 'merged', finishedAt: 2 }))).toBe(
      'The mission has started.',
    );
  });

  it("is not changed for an owner's Deploy, which starts no agent", () => {
    const deploy: MissionDeploy = {
      releases: [],
      step: 0,
      phase: 'ci',
      since: 1,
      target: 'abc',
      byOwner: true,
    };
    expect(modelChangeRefusal(mission({ deploy }))).toBe(
      'The mission waits to deploy; it starts no agent.',
    );
  });
});

describe('a kept worktree', () => {
  const worktree = { path: '/w/feat-7', branch: 'fix/7-header', workspaceId: '/w/feat-7' };

  it('is the newest of an aborted or failed mission of the same issue', () => {
    const sent = mission({ id: 'new' });
    const kept = mission({ id: 'old', state: 'aborted', finishedAt: 5, worktree });
    expect(keptWorktree(file(sent, kept), sent)).toEqual(worktree);
  });

  it('is never one of a merged mission, or of another issue', () => {
    const sent = mission({ id: 'new' });
    expect(
      keptWorktree(
        file(sent, mission({ id: 'm', state: 'merged', finishedAt: 5, worktree })),
        sent,
      ),
    ).toBeUndefined();
    expect(
      keptWorktree(
        file(
          sent,
          mission({
            id: 'o',
            state: 'failed',
            finishedAt: 5,
            worktree,
            issue: { ...sent.issue, number: 8 },
          }),
        ),
        sent,
      ),
    ).toBeUndefined();
  });
});

describe('the mission log', () => {
  const now = 100 * DAY;

  it('lists finished missions newest first, held ones included', () => {
    const log = missionLog(
      file(
        mission({ id: 'q' }),
        mission({ id: 'a', state: 'merged', finishedAt: 10 }),
        mission({ id: 'b', state: 'held', finishedAt: 30 }),
        mission({ id: 'c', state: 'failed', finishedAt: 20 }),
      ),
    );
    expect(log.map((each) => each.id)).toEqual(['b', 'c', 'a']);
  });

  it('keeps finished missions for 90 days, and every open one', () => {
    const kept = pruneMissions(
      file(
        mission({ id: 'old', state: 'merged', finishedAt: now - 91 * DAY }),
        mission({ id: 'recent', state: 'merged', finishedAt: now - 89 * DAY }),
        mission({ id: 'queued', sentAt: 1 }),
      ),
      now,
    );
    expect(kept.missions.map((each) => each.id)).toEqual(['recent', 'queued']);
  });

  it('counts what finished since the owner last looked', () => {
    const missions = file(
      mission({ id: 'a', state: 'merged', finishedAt: 10 }),
      mission({ id: 'b', state: 'failed', finishedAt: 30 }),
      mission({ id: 'c', state: 'working' }),
    );
    expect(newInLog({ ...missions, seenAt: 0 })).toBe(2);
    expect(newInLog({ ...missions, seenAt: 20 })).toBe(1);
    expect(newInLog({ ...missions, seenAt: 30 })).toBe(0);
  });
});

describe('the step of a running mission', () => {
  const working = mission({ state: 'working' });
  const pull = { number: 12, url: 'http://gitea/pulls/12' };

  it('waits on the owner while its agent waits, and works otherwise', () => {
    expect(missionStep(working, { agent: { status: 'blocked' }, pullRequest: undefined })).toEqual({
      _tag: 'Move',
      state: 'waiting',
    });
    expect(
      missionStep(mission({ state: 'waiting' }), {
        agent: { status: 'working' },
        pullRequest: undefined,
      }),
    ).toEqual({ _tag: 'Move', state: 'working' });
    expect(missionStep(working, { agent: { status: 'idle' }, pullRequest: undefined })).toEqual({
      _tag: 'Stay',
    });
  });

  it('moves to pull request once one is attached, and ends when it is merged or closed', () => {
    expect(
      missionStep(working, {
        agent: { status: 'working' },
        pullRequest: { ...pull, state: 'open' },
      }),
    ).toEqual({ _tag: 'Move', state: 'pull-request' });
    expect(
      missionStep(mission({ state: 'pull-request' }), {
        agent: undefined,
        pullRequest: { ...pull, state: 'merged' },
      }),
    ).toEqual({ _tag: 'Merged', pullRequest: pull });
    expect(
      missionStep(working, {
        agent: { status: 'idle' },
        pullRequest: { ...pull, state: 'closed' },
      }),
    ).toEqual({ _tag: 'Failed', reason: 'Pull request #12 was closed without merging.' });
  });

  it("waits while Claude's usage limit is reached, and goes on after it (spec 038)", () => {
    const limited = { agent: { status: 'working' }, pullRequest: undefined, limitedUntil: 5_000 };
    expect(missionStep(working, limited)).toEqual({
      _tag: 'Move',
      state: 'waiting',
      limitedUntil: 5_000,
    });
    const waiting = mission({ state: 'waiting', limitedUntil: 5_000 });
    expect(missionStep(waiting, limited)).toEqual({ _tag: 'Stay' });
    expect(
      missionStep(mission({ state: 'pull-request' }), {
        ...limited,
        pullRequest: { ...pull, state: 'open' },
      }),
    ).toEqual({ _tag: 'Move', state: 'waiting', limitedUntil: 5_000 });
    expect(missionStep(waiting, { agent: { status: 'working' }, pullRequest: undefined })).toEqual({
      _tag: 'Move',
      state: 'working',
      limitedUntil: undefined,
    });
    expect(
      missionStep(mission({ state: 'working', limitedUntil: 5_000 }), {
        agent: { status: 'working' },
        pullRequest: undefined,
      }),
    ).toEqual({ _tag: 'Move', state: 'working', limitedUntil: undefined });
  });

  it('is lost when its agent is gone, and stays lost', () => {
    expect(missionStep(working, { agent: undefined, pullRequest: undefined })).toEqual({
      _tag: 'Lost',
    });
    expect(
      missionStep(mission({ state: 'lost' }), {
        agent: { status: 'working' },
        pullRequest: undefined,
      }),
    ).toEqual({ _tag: 'Stay' });
  });
});

describe('the first prompt', () => {
  const input = {
    lane: 'hop' as const,
    issue: { number: 7, title: 'Fix the header', body: 'It overlaps.', url: 'http://gitea/7' },
    repository: { forge: 'gitea', host: 'gitea', owner: 'smotastic', name: 'pocket-home' },
    continued: false,
  };

  it('names the flight rules, the lane, the mission rules and the issue', () => {
    const prompt = missionPrompt(input);
    expect(prompt).toContain('issue #7 of smotastic/pocket-home');
    expect(prompt).toContain('flight-rules');
    expect(prompt).toContain('This is a hop');
    expect(prompt).toContain('comms-mission');
    expect(prompt).toContain('comms-attach-pull-request');
    expect(prompt).toContain('Never deploy.');
    // Comms closes the agent once it sees the merge, so done is reported before it.
    expect(prompt).toContain('done right before the merge call');
    expect(prompt).toContain('Issue #7: Fix the header');
    expect(prompt).toContain('It overlaps.');
    expect(prompt).not.toContain('Continue from your branch');
  });

  it('names CI as the gate before the merge on a planet with CI', () => {
    const prompt = missionPrompt(input);
    expect(prompt).toContain('once CI is green');
    expect(prompt).not.toContain('no CI');
  });

  it('names the verify command as the gate on a planet without CI (spec 072)', () => {
    const prompt = missionPrompt({ ...input, withoutCi: { verify: 'make check' } });
    expect(prompt).toContain(
      'This planet has no CI: run `make check` on your branch and merge the pull request yourself only once it passes',
    );
    expect(prompt).toContain('three attempts');
    expect(prompt).not.toContain('once CI is green');
  });

  it('names a full flight, and says to continue from the branch in a kept worktree', () => {
    const prompt = missionPrompt({ ...input, lane: 'full-flight', continued: true });
    expect(prompt).toContain('This is a full flight: flight-grill');
    expect(prompt).toContain('Continue from your branch');
  });
});

describe('deploy (spec 036)', () => {
  const file = (...missions: Array<Mission>) => ({ missions, seenAt: 0 });

  it('keeps releasing and deploying running, and the deploy endings finished', () => {
    expect(isRunning(mission({ state: 'releasing' }))).toBe(true);
    expect(isRunning(mission({ state: 'deploying' }))).toBe(true);
    for (const state of [
      'deployed',
      'rolled-back',
      'not-deployed',
      'nothing-to-release',
      'awaiting-deploy',
      'deploy-lost',
      'down',
      'released',
    ] as const) {
      expect(isFinished(mission({ state }))).toBe(true);
    }
  });

  it('knows a planet that waits for the owner to deploy, oldest first', () => {
    const older = mission({ id: 'a', state: 'awaiting-deploy', finishedAt: 1 });
    const newer = mission({ id: 'b', state: 'awaiting-deploy', finishedAt: 2 });
    const other = mission({ id: 'c', planet: 'other', state: 'awaiting-deploy', finishedAt: 0 });
    expect(awaitingDeploy(file(newer, other, older), older.planet).map((each) => each.id)).toEqual([
      'a',
      'b',
    ]);
    expect(planetWaitsForOwner(file(older), older.planet)).toBe(true);
    expect(planetWaitsForOwner(file(other), older.planet)).toBe(false);
    const queuedByDeploy = mission({
      state: 'queued',
      deploy: { releases: [], step: 0, phase: 'tag', since: 0, target: '' },
    });
    expect(planetWaitsForOwner(file(queuedByDeploy), queuedByDeploy.planet)).toBe(true);
  });

  it("names the planet's latest deploy, deployed or rolled back", () => {
    const deployed = mission({ id: 'a', state: 'deployed', finishedAt: 1 });
    const rolledBack = mission({ id: 'b', state: 'rolled-back', finishedAt: 2 });
    const merged = mission({ id: 'c', state: 'merged', finishedAt: 3 });
    expect(lastDeploy(file(deployed, rolledBack, merged), deployed.planet)?.id).toBe('b');
    expect(lastDeploy(file(merged), merged.planet)).toBeUndefined();
  });

  it('counts every failed release or deploy as a deploy failure, never an agent failure', () => {
    for (const state of ['rolled-back', 'down', 'deploy-lost'] as const) {
      expect(isDeployFailure(mission({ state }))).toBe(true);
    }
    expect(isDeployFailure(mission({ state: 'failed', versions: ['app-v0.2.0'] }))).toBe(true);
    expect(isDeployFailure(mission({ state: 'failed' }))).toBe(false);
    expect(isDeployFailure(mission({ state: 'deployed' }))).toBe(false);
  });

  it('knows the tags of failed releases and deploys as not released (issue 143)', () => {
    const failed = mission({ id: 'a', state: 'failed', versions: ['app-v0.3.1', 'web-v0.1.1'] });
    const rolledBack = mission({ id: 'b', state: 'rolled-back', versions: ['app-v0.3.2'] });
    const deployed = mission({ id: 'c', state: 'deployed', versions: ['app-v0.3.3'] });
    const other = mission({ id: 'd', planet: 'other', state: 'failed', versions: ['app-v0.9.0'] });
    expect([...unreleasedTags(file(failed, rolledBack, deployed, other), failed.planet)]).toEqual([
      'app-v0.3.1',
      'web-v0.1.1',
      'app-v0.3.2',
    ]);
    // web-v0.1.1 was refused; a later mission pushed and deployed it.
    const later = mission({ id: 'e', state: 'deployed', versions: ['web-v0.1.1'] });
    expect([...unreleasedTags(file(failed, later), failed.planet)]).toEqual(['app-v0.3.1']);
  });

  it('knows a release a failed mission deployed before its failure as released (issue 144)', () => {
    const rolledBack = mission({
      id: 'a',
      state: 'rolled-back',
      versions: ['app-v0.3.1', 'web-v0.1.1', 'docs-v0.2.0'],
      releases: [
        { tag: 'app-v0.3.1', outcome: 'deployed' },
        { tag: 'web-v0.1.1', outcome: 'rolled-back' },
        { tag: 'docs-v0.2.0', outcome: 'not-started' },
      ],
    });
    expect([...unreleasedTags(file(rolledBack), rolledBack.planet)]).toEqual([
      'web-v0.1.1',
      'docs-v0.2.0',
    ]);
    expect(liveTags(rolledBack)).toEqual(['app-v0.3.1']);
    expect(notLiveTags(rolledBack)).toEqual(['web-v0.1.1', 'docs-v0.2.0']);
    // A mission saved before issue 144 knows only its versions.
    const before = mission({ state: 'rolled-back', versions: ['app-v0.3.1'] });
    expect(liveTags(before)).toEqual([]);
    expect(notLiveTags(before)).toEqual(['app-v0.3.1']);
    expect(liveTags(mission({ state: 'deployed', versions: ['app-v0.3.1'] }))).toEqual([
      'app-v0.3.1',
    ]);
  });

  describe('the outcome of each release (issue 144)', () => {
    const deploy = (overrides: Partial<MissionDeploy>): MissionDeploy => ({
      releases: [
        { tag: 'app-v0.3.1', version: '0.3.1', app: 'pocket-app' },
        { tag: 'lib-v1.0.1', version: '1.0.1' },
        { tag: 'web-v0.1.1', version: '0.1.1', app: 'pocket-web' },
        { tag: 'api-v0.5.1', version: '0.5.1', app: 'pocket-api' },
      ],
      step: 2,
      phase: 'deploy',
      since: 0,
      target: 'c1',
      ...overrides,
    });

    it('keeps the deploys before a failing deploy and starts none after it', () => {
      expect(releaseOutcomes(deploy({}), 'rolled-back', 'web-v0.1.1')).toEqual([
        { tag: 'app-v0.3.1', outcome: 'deployed' },
        { tag: 'lib-v1.0.1', outcome: 'released' },
        { tag: 'web-v0.1.1', outcome: 'rolled-back' },
        { tag: 'api-v0.5.1', outcome: 'not-started' },
      ]);
    });

    it('deploys nothing when a release fails before the deploys', () => {
      expect(releaseOutcomes(deploy({ phase: 'build', step: 0 }), 'failed', 'lib-v1.0.1')).toEqual([
        { tag: 'app-v0.3.1', outcome: 'not-started' },
        { tag: 'lib-v1.0.1', outcome: 'failed' },
        { tag: 'web-v0.1.1', outcome: 'not-started' },
        { tag: 'api-v0.5.1', outcome: 'not-started' },
      ]);
    });

    it('words the deploys that stay and the ones that did not start', () => {
      expect(otherReleasesWords(releaseOutcomes(deploy({}), 'rolled-back', 'web-v0.1.1'))).toEqual([
        'app-v0.3.1 was deployed before it and stays.',
        'api-v0.5.1 was not deployed.',
      ]);
      expect(
        otherReleasesWords(releaseOutcomes(deploy({ step: 3 }), 'down', 'api-v0.5.1')),
      ).toEqual(['app-v0.3.1, web-v0.1.1 were deployed before it and stay.']);
      expect(
        otherReleasesWords(releaseOutcomes(deploy({ phase: 'tag' }), 'failed', 'lib-v1.0.1')),
      ).toEqual([]);
    });

    it('marks every release of a deployed mission as deployed or released', () => {
      expect(releaseOutcomes(deploy({ step: 3 }), 'deployed', undefined)).toEqual([
        { tag: 'app-v0.3.1', outcome: 'deployed' },
        { tag: 'lib-v1.0.1', outcome: 'released' },
        { tag: 'web-v0.1.1', outcome: 'deployed' },
        { tag: 'api-v0.5.1', outcome: 'deployed' },
      ]);
    });
  });

  it('pauses the planet on its latest deploy failure until the owner resumes it (spec 037)', () => {
    const lost = mission({ id: 'a', state: 'deploy-lost', finishedAt: 2 });
    const agentFailed = mission({ id: 'b', state: 'failed', finishedAt: 3 });
    expect(pausingDeploy(file(lost, agentFailed), lost.planet)?.id).toBe('a');
    expect(pausingDeploy(file({ ...lost, resumedAt: 4 }), lost.planet)).toBeUndefined();
    const later = mission({ id: 'c', state: 'deployed', finishedAt: 5 });
    expect(pausingDeploy(file(lost, later), lost.planet)).toBeUndefined();
    const releaseFailed = mission({ id: 'd', state: 'failed', versions: [], finishedAt: 6 });
    expect(pausingDeploy(file(later, releaseFailed), lost.planet)?.id).toBe('d');
  });

  it('words a down planet as urgent', () => {
    expect(failureWords('down', 'pocket-lens').title).toBe(
      'pocket-lens is down: deploy and rollback failed',
    );
    expect(failureWords('deploy-lost', 'pocket-lens').next).toContain('by hand');
  });
});

describe('a merge a release already holds (spec 046)', () => {
  const none: ReadonlySet<string> = new Set();
  const comms = { tag: 'comms-v', paths: ['apps/comms/'] };
  const files = ['apps/comms/a.ts'];

  it('names the tag that holds the merge', () => {
    expect(shippedIn([comms], files, ['comms-v0.14.0'], none)).toEqual(['comms-v0.14.0']);
  });

  it('names the oldest tag of a release, by version', () => {
    expect(
      shippedIn([comms], files, ['comms-v0.19.0', 'comms-v0.9.1', 'comms-v0.14.0'], none),
    ).toEqual(['comms-v0.9.1']);
  });

  it('names one tag for each release whose paths the merge changed, in their order', () => {
    const releases = [
      { tag: 'coach-v', paths: [] },
      { tag: 'coach-web-v', paths: ['apps/web/'] },
      { tag: 'buddy-v', paths: ['apps/buddy/'] },
    ];
    expect(
      shippedIn(
        releases,
        ['apps/web/a.ts'],
        ['coach-web-v0.4.0', 'coach-v0.15.0', 'coach-web-v0.3.0', 'coach-v0.14.1', 'buddy-v1.2.0'],
        none,
      ),
    ).toEqual(['coach-v0.14.1', 'coach-web-v0.3.0']);
  });

  it('ignores a release whose paths the merge did not change', () => {
    expect(shippedIn([comms], ['apps/buddy/a.ts'], ['comms-v0.14.0'], none)).toEqual([]);
  });

  it('ignores a tag of no release, and a failed release', () => {
    expect(
      shippedIn(
        [comms],
        files,
        ['other-v1.0.0', 'comms-vx', 'comms-v0.5.0'],
        new Set(['comms-v0.5.0']),
      ),
    ).toEqual([]);
  });

  it('names none when no tag holds the merge', () => {
    expect(shippedIn([comms], files, [], none)).toEqual([]);
  });
});
