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
/** The most pull request chips the line shows; the others count as "+N". */
export const MAX_CHIPS = 2;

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

/** The start of the line: the issue, or a quiet text when there is none to show. */
export type Lead =
  | {
      readonly kind: 'issue';
      readonly number: string;
      readonly title: string;
      /** Its tooltip. */
      readonly source: 'from the mission' | 'from the branch name';
      readonly url: string;
      readonly readable: boolean;
    }
  | { readonly kind: 'quiet'; readonly text: string };

/** One attached pull request as a chip: its number, colored by its state. */
export interface Chip {
  readonly number: string;
  readonly state: 'open' | 'merged' | 'closed' | undefined;
  readonly url: string;
  /** Its tooltip: its title, or that the forge cannot read it. */
  readonly title: string;
}

/** The one line of the Current work card. */
export interface Card {
  /** The focused agent's name, for the line's tooltip; none when the terminal runs no agent. */
  readonly agent: string | undefined;
  readonly lead: Lead;
  readonly chips: ReadonlyArray<Chip>;
  /** How many attached pull requests have no chip. */
  readonly more: number;
  /** Why the last ask failed, shown as a warning mark with this tooltip. */
  readonly note: string | undefined;
}

/**
 * The agent as Pocket Comms knows it: its Herdr address, without the machine a Herdr window on
 * another computer puts first (`<machine>/<id>`), as the server's herdr-core names it.
 */
export const commsRefOf = (address: string): string => address.slice(address.lastIndexOf('/') + 1);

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

const leadOf = (issue: Work['issue']): Lead =>
  issue === undefined
    ? { kind: 'quiet', text: 'No issue' }
    : {
        kind: 'issue',
        number: `#${issue.number}`,
        title: issue.title ?? UNREADABLE,
        source: issue.source === 'mission' ? 'from the mission' : 'from the branch name',
        url: issue.url,
        readable: issue.title !== undefined,
      };

const chipOf = (pr: Work['pullRequests'][number]): Chip => ({
  number: `#${pr.number}`,
  state: pr.state,
  url: pr.url,
  title: pr.title ?? UNREADABLE,
});

const quiet = (text: string): Lead => ({ kind: 'quiet', text });

/** What the line shows, with `name` as the agent's name in its tooltip. */
export const cardOf = (state: WorkState, name: string | undefined): Card => {
  const { work, note } = state;
  if (state.agent === undefined) {
    return {
      agent: undefined,
      lead: quiet('The focused terminal runs no agent'),
      chips: [],
      more: 0,
      note: undefined,
    };
  }
  if (work === undefined) {
    return {
      agent: name,
      lead: quiet(note === undefined ? 'Reading the current work…' : 'No current work read yet'),
      chips: [],
      more: 0,
      note,
    };
  }
  return {
    agent: name,
    lead: leadOf(work.issue),
    chips: work.pullRequests.slice(0, MAX_CHIPS).map(chipOf),
    more: Math.max(0, work.pullRequests.length - MAX_CHIPS),
    note,
  };
};
