import type { CurrentWork } from '@pocket-comms/comms-contract';
import { describe, expect, it } from 'vitest';
import {
  answered,
  cardOf,
  EMPTY_WORK,
  focusOn,
  needsAsk,
  REFRESH_MS,
  type WorkState,
} from './current-work-model.js';
import type { Outcome } from './notice.js';

type Work = typeof CurrentWork.Type;
type PullRequest = Work['pullRequests'][number];

const G = 'http://localhost:3000/smotastic/pocket-comms';

const pr = (number: number, title: string, state: 'open' | 'merged' | 'closed'): PullRequest => ({
  owner: 'smotastic',
  name: 'pocket-comms',
  number,
  url: `${G}/pulls/${number}`,
  title,
  state,
});

const ok = (value: Work): Outcome<Work> => ({ ok: true, value });

/** The state after the focus moved to `agent` and Pocket Comms answered `work`. */
const shown = (work: Work, agent = 't2b'): WorkState =>
  answered(focusOn(EMPTY_WORK, agent, 0), agent, ok(work), 0);

describe('the current work card', () => {
  it('shows the mission’s issue and its pull requests with their states', () => {
    const card = cardOf(
      shown({
        issue: {
          number: 212,
          url: `${G}/issues/212`,
          source: 'mission',
          title: 'Relay Station times out',
        },
        pullRequests: [pr(258, 'fix: retry the ping', 'open'), pr(255, 'test: slow', 'merged')],
      }),
      'comms-fix-212',
    );

    expect(card).toEqual({
      agent: 'comms-fix-212',
      lines: [
        {
          kind: 'issue',
          number: '#212',
          title: 'Relay Station times out',
          source: 'from the mission',
          url: `${G}/issues/212`,
          readable: true,
        },
        {
          kind: 'pull-request',
          number: '#258',
          title: 'fix: retry the ping',
          state: 'open',
          url: `${G}/pulls/258`,
          readable: true,
        },
        {
          kind: 'pull-request',
          number: '#255',
          title: 'test: slow',
          state: 'merged',
          url: `${G}/pulls/255`,
          readable: true,
        },
      ],
      note: undefined,
    });
  });

  it('says where a branch’s issue came from', () => {
    const card = cardOf(
      shown({
        issue: { number: 251, url: `${G}/issues/251`, source: 'branch', title: 'PRs in Herdr' },
        pullRequests: [pr(252, 'feat: card', 'open')],
      }),
      'x',
    );

    expect(card.lines[0]).toMatchObject({ number: '#251', source: 'from the branch name' });
  });

  it('says that the branch has no issue, and still lists the pull requests', () => {
    const card = cardOf(shown({ pullRequests: [pr(249, 'feat: diff', 'merged')] }), 'x');

    expect(card.lines[0]).toEqual({ kind: 'quiet', text: 'No issue for this branch' });
    expect(card.lines[1]).toMatchObject({ kind: 'pull-request', number: '#249' });
  });

  it('says that no pull request is attached', () => {
    const card = cardOf(
      shown({
        issue: { number: 251, url: `${G}/issues/251`, source: 'branch', title: 'PRs' },
        pullRequests: [],
      }),
      'x',
    );

    expect(card.lines.at(-1)).toEqual({ kind: 'quiet', text: 'No pull request attached' });
  });

  it('shows a pull request or an issue the forge cannot read by its number', () => {
    const card = cardOf(
      shown({
        issue: { number: 251, url: `${G}/issues/251`, source: 'branch' },
        pullRequests: [
          {
            owner: 'smotastic',
            name: 'pocket-comms',
            number: 250,
            url: `${G}/pulls/250`,
            unavailable: 'tea cannot reach localhost.',
          },
        ],
      }),
      'x',
    );

    expect(card.lines).toEqual([
      {
        kind: 'issue',
        number: '#251',
        title: 'The forge cannot read it',
        source: 'from the branch name',
        url: `${G}/issues/251`,
        readable: false,
      },
      {
        kind: 'pull-request',
        number: '#250',
        title: 'The forge cannot read it',
        state: undefined,
        url: `${G}/pulls/250`,
        readable: false,
      },
    ]);
  });

  it('shows at most 4 pull requests and counts the others', () => {
    const many = [260, 259, 257, 256, 254, 253].map((number) => pr(number, 't', 'open'));
    const card = cardOf(shown({ pullRequests: many }), 'x');

    expect(card.lines.filter((line) => line.kind === 'pull-request')).toHaveLength(4);
    expect(card.lines.at(-1)).toEqual({ kind: 'quiet', text: '+2 more' });
  });

  it('says that the focused terminal runs no agent', () => {
    const state = focusOn(shown({ pullRequests: [] }), undefined, 5);

    expect(cardOf(state, undefined)).toEqual({
      agent: undefined,
      lines: [{ kind: 'quiet', text: 'The focused terminal runs no agent' }],
      note: undefined,
    });
  });
});

describe('when the card asks Pocket Comms', () => {
  it('asks at once when the focus moves to another agent', () => {
    const state = shown({ pullRequests: [] }, 't2b');

    expect(needsAsk(state, 't2b', 1_000)).toBe(false);
    expect(needsAsk(state, 't2f', 1_000)).toBe(true);
    expect(needsAsk(state, undefined, 1_000)).toBe(false);
  });

  it('asks again every 30 seconds', () => {
    const state = shown({ pullRequests: [] }, 't2b');

    expect(needsAsk(state, 't2b', REFRESH_MS - 1)).toBe(false);
    expect(needsAsk(state, 't2b', REFRESH_MS)).toBe(true);
  });

  it('forgets the last agent’s work when the focus moves, until the new answer comes', () => {
    const state = focusOn(shown({ pullRequests: [pr(1, 't', 'open')] }, 't2b'), 't2f', 10);

    expect(cardOf(state, 'other').lines).toEqual([
      { kind: 'quiet', text: 'Reading the current work…' },
    ]);
  });

  it('drops an answer for an agent that no longer has the focus', () => {
    const state = focusOn(EMPTY_WORK, 't2f', 0);

    expect(answered(state, 't2b', ok({ pullRequests: [] }), 1)).toBe(state);
  });

  it('keeps what it showed and says so when Pocket Comms cannot be reached', () => {
    const before = shown({ pullRequests: [pr(252, 'feat: card', 'open')] });
    const after = answered(
      before,
      't2b',
      { ok: false, notice: { kind: 'unreachable', text: 'Pocket Comms cannot be reached at x.' } },
      REFRESH_MS,
    );

    const card = cardOf(after, 'x');
    expect(card.lines[1]).toMatchObject({ number: '#252' });
    expect(card.note).toBe('Cannot reach Pocket Comms');
    expect(needsAsk(after, 't2b', REFRESH_MS + 1)).toBe(false);
  });

  it('shows the refusal of Pocket Comms as the note', () => {
    const after = answered(
      focusOn(EMPTY_WORK, 't2b', 0),
      't2b',
      { ok: false, notice: { kind: 'refused', text: 'No agent t2b.' } },
      0,
    );

    expect(cardOf(after, 'x').note).toBe('No agent t2b.');
  });

  it('clears the note once an answer comes again', () => {
    const failed = answered(
      focusOn(EMPTY_WORK, 't2b', 0),
      't2b',
      { ok: false, notice: { kind: 'timeout', text: 'late' } },
      0,
    );

    expect(cardOf(answered(failed, 't2b', ok({ pullRequests: [] }), 1), 'x').note).toBeUndefined();
  });
});
