import { describe, expect, it } from 'vitest';
import { currentIssueOf, issuePageOf } from './current-work.js';
import type { Mission } from './mission.js';

const mission = (overrides: Partial<Mission> = {}): Mission => ({
  id: 'm1',
  planet: 'pocket-comms',
  repository: { forge: 'gitea', host: 'gitea', owner: 'smotastic', name: 'pocket-comms' },
  issue: {
    number: 212,
    title: 'Show the PRs',
    url: 'http://gitea/smotastic/pocket-comms/issues/212',
  },
  lane: 'full-flight',
  state: 'working',
  sentAt: 1_000,
  ...overrides,
});

const agent = { name: 'feat-212', session: 's-1' };

describe('currentIssueOf', () => {
  it('takes the issue of the mission the agent carries out, by its name', () => {
    expect(currentIssueOf([mission({ agent: 'feat-212' })], agent, undefined)).toEqual({
      source: 'mission',
      number: 212,
      title: 'Show the PRs',
      url: 'http://gitea/smotastic/pocket-comms/issues/212',
    });
  });

  it('takes the mission of the agent’s conversation, by its session', () => {
    expect(
      currentIssueOf([mission({ agent: undefined, session: 's-1' })], agent, undefined)?.number,
    ).toBe(212);
  });

  it('takes the newest of several missions', () => {
    const older = mission({ id: 'a', agent: 'feat-212', sentAt: 1 });
    const newer = mission({
      id: 'b',
      agent: 'feat-212',
      sentAt: 2,
      issue: { number: 213, title: 'Next', url: 'u' },
    });
    expect(currentIssueOf([newer, older], agent, undefined)?.number).toBe(213);
    expect(currentIssueOf([older, newer], agent, undefined)?.number).toBe(213);
  });

  it('ignores the missions of other agents', () => {
    const other = mission({ agent: 'other', session: 's-2' });
    expect(currentIssueOf([other], agent, undefined)).toBeUndefined();
  });

  it('takes the number of the branch name when the agent is on no mission', () => {
    expect(currentIssueOf([], agent, 'feat/251-prs-in-herdr')).toEqual({
      source: 'branch',
      number: 251,
    });
  });

  it('has none when the branch carries no number', () => {
    expect(currentIssueOf([], agent, 'feat/prs-in-herdr')).toBeUndefined();
    expect(currentIssueOf([], { name: undefined, session: undefined }, undefined)).toBeUndefined();
  });

  it('prefers the mission over the branch name', () => {
    expect(
      currentIssueOf([mission({ agent: 'feat-212' })], agent, 'feat/251-prs-in-herdr')?.source,
    ).toBe('mission');
  });

  it('does not match an agent without a name or session to missions without them', () => {
    expect(
      currentIssueOf(
        [mission({ agent: undefined, session: undefined })],
        { name: undefined, session: undefined },
        undefined,
      ),
    ).toBeUndefined();
  });
});

describe('issuePageOf', () => {
  it('builds the issue page on Gitea and GitHub', () => {
    expect(issuePageOf('gitea', 'http://localhost:3000/smotastic/pocket-comms', 251)).toBe(
      'http://localhost:3000/smotastic/pocket-comms/issues/251',
    );
    expect(issuePageOf('github', 'https://github.com/me/app/', 3)).toBe(
      'https://github.com/me/app/issues/3',
    );
  });

  it('builds the issue page on GitLab', () => {
    expect(issuePageOf('gitlab', 'https://gitlab.com/me/app', 3)).toBe(
      'https://gitlab.com/me/app/-/issues/3',
    );
  });
});
