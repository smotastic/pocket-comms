import type { CurrentWork } from '@pocket-comms/comms-contract';
import type { Outcome } from './notice.js';

// The sidebar's Current work card (spec 068): the issue and the attached pull requests of the
// agent in the focused terminal. The view asks Pocket Comms; this module decides when and what
// the card shows.

type Work = typeof CurrentWork.Type;

/** How often the card asks again for the same agent (requirement 14). */
export const REFRESH_MS = 30_000;
/** How often the view looks which terminal has the focus. */
export const FOCUS_MS = 1_000;
/** The most pull request rows the card shows (requirement 11). */
export const MAX_ROWS = 4;

const UNREADABLE = 'The forge cannot read it';

export interface WorkState {
  /** The Herdr address of the focused agent; none when the focused terminal runs none. */
  readonly agent: string | undefined;
  /** The last answer for that agent. */
  readonly work: Work | undefined;
  /** Why the last ask failed; the card keeps the last answer under it (requirement 15). */
  readonly note: string | undefined;
  /** When the card last asked for that agent. */
  readonly askedAt: number;
}

export const EMPTY_WORK: WorkState = {
  agent: undefined,
  work: undefined,
  note: undefined,
  askedAt: 0,
};

export type CardLine =
  | {
      readonly kind: 'issue';
      readonly number: string;
      readonly title: string;
      readonly source: 'from the mission' | 'from the branch name';
      readonly url: string;
      readonly readable: boolean;
    }
  | {
      readonly kind: 'pull-request';
      readonly number: string;
      readonly title: string;
      readonly state: 'open' | 'merged' | 'closed' | undefined;
      readonly url: string;
      readonly readable: boolean;
    }
  | { readonly kind: 'quiet'; readonly text: string };

export interface Card {
  /** The agent's name in the header; none when the focused terminal runs no agent. */
  readonly agent: string | undefined;
  readonly lines: ReadonlyArray<CardLine>;
  readonly note: string | undefined;
}

/** Whether the card asks Pocket Comms now: at once for another agent, else every 30 seconds. */
export const needsAsk = (state: WorkState, agent: string | undefined, now: number): boolean =>
  agent !== undefined && (agent !== state.agent || now - state.askedAt >= REFRESH_MS);

/**
 * The card asks for `agent` now. Another agent starts with nothing shown, so the last agent's
 * work never shows under the new name.
 */
export const focusOn = (state: WorkState, agent: string | undefined, now: number): WorkState =>
  agent === state.agent
    ? { ...state, askedAt: now }
    : { agent, work: undefined, note: undefined, askedAt: now };

/** The answer for `agent`; one for an agent that lost the focus meanwhile changes nothing. */
export const answered = (
  state: WorkState,
  agent: string,
  outcome: Outcome<Work>,
  now: number,
): WorkState => {
  if (agent !== state.agent) return state;
  if (outcome.ok) return { agent, work: outcome.value, note: undefined, askedAt: now };
  const note =
    outcome.notice.kind === 'unreachable' || outcome.notice.kind === 'timeout'
      ? 'Cannot reach Pocket Comms'
      : outcome.notice.text;
  return { ...state, note, askedAt: now };
};

const issueLine = (issue: Work['issue']): CardLine =>
  issue === undefined
    ? { kind: 'quiet', text: 'No issue for this branch' }
    : {
        kind: 'issue',
        number: `#${issue.number}`,
        title: issue.title ?? UNREADABLE,
        source: issue.source === 'mission' ? 'from the mission' : 'from the branch name',
        url: issue.url,
        readable: issue.title !== undefined,
      };

const pullRequestLine = (pr: Work['pullRequests'][number]): CardLine => ({
  kind: 'pull-request',
  number: `#${pr.number}`,
  title: pr.title ?? UNREADABLE,
  state: pr.state,
  url: pr.url,
  readable: pr.title !== undefined,
});

/** What the card shows, with `name` as the agent's name in its header. */
export const cardOf = (state: WorkState, name: string | undefined): Card => {
  if (state.agent === undefined) {
    return {
      agent: undefined,
      lines: [{ kind: 'quiet', text: 'The focused terminal runs no agent' }],
      note: undefined,
    };
  }
  const { work, note } = state;
  if (work === undefined) {
    return {
      agent: name,
      lines: note === undefined ? [{ kind: 'quiet', text: 'Reading the current work…' }] : [],
      note,
    };
  }
  const more = work.pullRequests.length - MAX_ROWS;
  return {
    agent: name,
    lines: [
      issueLine(work.issue),
      ...work.pullRequests.slice(0, MAX_ROWS).map(pullRequestLine),
      ...(work.pullRequests.length === 0
        ? [{ kind: 'quiet', text: 'No pull request attached' } as const]
        : []),
      ...(more > 0 ? [{ kind: 'quiet', text: `+${more} more` } as const] : []),
    ],
    note,
  };
};
