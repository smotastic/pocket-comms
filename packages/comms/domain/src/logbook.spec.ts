import { describe, expect, it } from 'vitest';
import type { NewActivity } from './activity.js';
import {
  DEFAULT_AUTOPILOT,
  newNight,
  type AutopilotFile,
  type AutopilotNight,
} from './autopilot.js';
import {
  activityEntry,
  activityOfEntry,
  autopilotEntries,
  missionEntries,
  planetEntries,
  preflightEntry,
  taskStartEntry,
} from './logbook.js';
import type { Mission, MissionDeploy, MissionsFile } from './mission.js';
import type { PlanetRegistry, Preflight } from './planet.js';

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

const registry = (...planets: PlanetRegistry['planets']): PlanetRegistry => ({ planets });

const preflight = (failing: ReadonlyArray<string> = []): Preflight => ({
  result: failing.length === 0 ? 'go' : 'no-go',
  checks: [
    { check: 'agents-md', passed: true, reason: 'AGENTS.md is there.' },
    ...failing.map((reason) => ({ check: 'ci-green' as const, passed: false, reason })),
  ],
  deploy: { deploys: false, checks: [], apps: [] },
});

describe('planetEntries', () => {
  it('records every planet of the first registry as registered', () => {
    const entries = planetEntries(undefined, registry({ name: 'a', autonomy: 'manual' }));
    expect(entries).toEqual([
      {
        kind: 'planets',
        type: 'registered',
        planet: 'a',
        text: 'a was registered.',
        details: { autonomy: 'manual' },
      },
    ]);
  });

  it('records unregistered planets and changed autonomy levels, and nothing for the apps', () => {
    const before = registry(
      { name: 'a', autonomy: 'manual' },
      { name: 'b', autonomy: 'missions' },
      { name: 'c', autonomy: 'manual' },
    );
    const after = registry(
      { name: 'b', autonomy: 'autopilot' },
      { name: 'c', autonomy: 'manual', apps: ['c'] },
    );
    expect(planetEntries(before, after).map((each) => [each.type, each.planet, each.text])).toEqual(
      [
        ['unregistered', 'a', 'a was unregistered.'],
        ['autonomy', 'b', "b's autonomy level changed from missions to autopilot."],
      ],
    );
  });
});

describe('preflightEntry', () => {
  it('records the first result of a planet', () => {
    expect(preflightEntry('a', preflight(), undefined)).toEqual({
      kind: 'preflight',
      type: 'go',
      planet: 'a',
      text: "a's preflight turned go.",
      details: { failing: [] },
    });
  });

  it('records nothing when the result did not change', () => {
    expect(preflightEntry('a', preflight(['CI is red.']), 'no-go')).toBeUndefined();
  });

  it('names each failing check of a no-go', () => {
    const entry = preflightEntry('a', preflight(['CI is red.']), 'go');
    expect(entry?.type).toBe('no-go');
    expect(entry?.text).toBe("a's preflight turned no-go: ci-green: CI is red.");
    expect(entry?.details).toEqual({ failing: [{ check: 'ci-green', reason: 'CI is red.' }] });
  });
});

describe('missionEntries', () => {
  it('records a new mission with its state', () => {
    const [entry] = missionEntries(file(), file(mission()));
    expect(entry).toMatchObject({
      kind: 'missions',
      type: 'state',
      planet: 'pocket-home',
      text: 'Mission #7 Fix the header (hop) is queued.',
      details: { mission: 'm1', from: null, to: 'queued', autopilot: false },
    });
  });

  it('records a change of state with its reason, and nothing for an unchanged mission', () => {
    const same = mission({ id: 'm2' });
    const before = file(mission({ state: 'working' }), same);
    const after = file(mission({ state: 'failed', reason: 'CI stayed red.' }), same);
    const entries = missionEntries(before, after);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.text).toBe('Mission #7 Fix the header: working → failed. CI stayed red.');
    expect(entries[0]?.details).toMatchObject({ from: 'working', to: 'failed' });
  });

  it('names a mission that a release cut elsewhere ended (spec 046)', () => {
    const before = file(mission({ state: 'awaiting-deploy' }));
    const after = file(
      mission({
        state: 'released',
        reason: 'It shipped in home-v1.2.0, a release Mission Control did not cut.',
      }),
    );
    expect(missionEntries(before, after)[0]?.text).toBe(
      'Mission #7 Fix the header: waiting for the Deploy → merged, released elsewhere. It shipped in home-v1.2.0, a release Mission Control did not cut.',
    );
  });

  const deploy = (overrides: Partial<MissionDeploy> = {}): MissionDeploy => ({
    releases: [{ tag: 'home-v1.2.0', version: '1.2.0', app: 'pocket-home' }],
    step: 0,
    phase: 'deploy',
    since: 0,
    backup: false,
    target: 'abc',
    ...overrides,
  });

  it('records a deploy once its script runs, and the releases once they ended', () => {
    const deploying = mission({ state: 'deploying', deploy: deploy() });
    const started = mission({ state: 'deploying', deploy: deploy({ job: 'j1' }) });
    expect(missionEntries(file(deploying), file(started)).map((each) => each.text)).toEqual([
      'Deploying home-v1.2.0 of #7 Fix the header.',
    ]);
    const done = mission({
      state: 'deployed',
      releases: [{ tag: 'home-v1.2.0', outcome: 'deployed' }],
    });
    expect(missionEntries(file(started), file(done)).map((each) => each.type)).toEqual([
      'state',
      'release',
    ]);
  });

  it('records the pause of a failed deploy and the owner resuming it', () => {
    const rolled = mission({ state: 'rolled-back', fixIssue: 9 });
    const paused = missionEntries(file(mission({ state: 'deploying' })), file(rolled));
    expect(paused.map((each) => each.type)).toEqual(['state', 'paused']);
    expect(paused[1]?.text).toBe(
      'pocket-home is paused: the deploy of #7 Fix the header is rolled back.',
    );
    const resumed = missionEntries(file(rolled), file({ ...rolled, resumedAt: 5 }));
    expect(resumed.map((each) => [each.type, each.text])).toEqual([
      ['resumed', 'The owner resumed pocket-home after #7 Fix the header.'],
    ]);
  });
});

describe('autopilotEntries', () => {
  const autopilot = (night: AutopilotNight | undefined): AutopilotFile => ({
    settings: { ...DEFAULT_AUTOPILOT, budget: 3 },
    triaged: [],
    night,
  });
  const night = (overrides: Partial<AutopilotNight> = {}): AutopilotNight => ({
    ...newNight('2026-12-03T23:00'),
    ...overrides,
  });

  it('records nothing while the night is unchanged', () => {
    const same = night();
    expect(autopilotEntries(autopilot(same), autopilot(same))).toEqual([]);
    expect(autopilotEntries(autopilot(undefined), autopilot(undefined))).toEqual([]);
  });

  it('records a window that opened with its budget', () => {
    expect(autopilotEntries(autopilot(undefined), autopilot(night()))).toEqual([
      {
        kind: 'autopilot',
        type: 'window-opened',
        planet: undefined,
        text: 'Autopilot window 2026-12-03T23:00 opened, with a budget of 3.',
        details: { window: '2026-12-03T23:00', budget: 3 },
      },
    ]);
  });

  it('records new verdicts, a skipped triage, sent missions, the stop and the close', () => {
    const verdict = (number: number) => ({
      number,
      title: `Issue ${number}`,
      url: `http://gitea/i/${number}`,
      verdict: 'hop' as const,
      reason: 'Small.',
    });
    const before = night({ triage: [{ planet: 'a', verdicts: [verdict(1)] }] });
    const after = night({
      triaged: true,
      triage: [
        { planet: 'a', verdicts: [verdict(1), verdict(2)] },
        { planet: 'b', verdicts: [], skipped: 'Gitea did not answer.' },
      ],
      sent: ['m1', 'm2'],
      stopped: 'two missions in a row failed.',
      summarySent: true,
    });
    expect(
      autopilotEntries(autopilot(before), autopilot(after)).map((each) => [
        each.type,
        each.planet,
        each.text,
      ]),
    ).toEqual([
      ['verdict', 'a', 'Triage of #2 Issue 2: hop — Small.'],
      ['triage-skipped', 'b', 'Triage of b skipped: Gitea did not answer.'],
      ['sent', undefined, 'Autopilot sent a mission: 1 of its budget of 3 used, 2 left.'],
      ['sent', undefined, 'Autopilot sent a mission: 2 of its budget of 3 used, 1 left.'],
      ['stopped', undefined, 'Autopilot stopped sending: two missions in a row failed.'],
      ['window-closed', undefined, 'Autopilot window 2026-12-03T23:00 closed: 2 missions sent.'],
    ]);
  });
});

describe('agents entries', () => {
  const subject = {
    paneId: 'w1:p1',
    ref: 'kirk',
    name: 'kirk',
    workspace: 'feature',
    planet: 'app',
    worktree: 'feature',
  };

  it('keeps the change as its details and words it for the owner', () => {
    const change: NewActivity = { type: 'prompt', excerpt: 'Fix it', images: 2, agent: subject };
    expect(activityEntry(change)).toEqual({
      kind: 'agents',
      type: 'prompt',
      planet: 'app',
      text: 'The owner prompted kirk: Fix it (2 images)',
      details: change,
    });
    expect(activityEntry({ type: 'status', status: 'blocked', agent: subject }).text).toBe(
      'kirk needs the owner.',
    );
  });

  it('reads an agents entry back as its Activity event, after a trip through JSON', () => {
    const change: NewActivity = {
      type: 'keys',
      keys: ['enter'],
      agent: { ...subject, name: undefined, worktree: undefined },
    };
    const saved: unknown = JSON.parse(JSON.stringify(activityEntry(change).details));
    const details = typeof saved === 'object' && saved !== null ? { ...saved } : {};
    expect(activityOfEntry({ id: 'e1', at: 5, kind: 'agents', details })).toEqual({
      ...change,
      id: 'e1',
      at: 5,
    });
    expect(
      activityOfEntry({ id: 'e2', at: 5, kind: 'agents', details: { type: 'task-started' } }),
    ).toBeUndefined();
    expect(activityOfEntry({ id: 'e3', at: 5, kind: 'planets', details })).toBeUndefined();
  });

  it('words Chat about this and reads it back', () => {
    const change: NewActivity = { type: 'chatted', agent: subject };
    expect(activityEntry(change).text).toBe(
      'The owner chose to chat with kirk about its questions.',
    );
    const saved: unknown = JSON.parse(JSON.stringify(activityEntry(change).details));
    const details = typeof saved === 'object' && saved !== null ? { ...saved } : {};
    expect(activityOfEntry({ id: 'e4', at: 5, kind: 'agents', details })).toEqual({
      ...change,
      id: 'e4',
      at: 5,
    });
  });

  it('records a task start with its agent and delivery', () => {
    const entry = taskStartEntry({
      folder: '/w/app/feature',
      planet: 'app',
      branch: 'feat/7-header',
      issue: 7,
      kind: 'claude',
      agent: 'kirk',
      delivery: 'not-sent',
      reason: 'The agent waits.',
    });
    expect(entry).toMatchObject({
      kind: 'agents',
      type: 'task-started',
      planet: 'app',
      text: 'Task feat/7-header for #7 started with kirk (claude): not sent.',
    });
  });
});
