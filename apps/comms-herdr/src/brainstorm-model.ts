import type { BrainstormEntry } from '@pocket-comms/comms-contract';
import { type ChatView, emptyChat, foldChat, type ToolState } from '@smotastic/pocket-agent/chat';
import type { Decision, Proposal, StoredEntry } from './comms.js';

// The brainstorm as the column shows it (spec 057, requirement 6), folded with the web app's fold
// from the entries the mod reads.

export type BrainstormView = ChatView<typeof BrainstormEntry.Type>;

export const emptyBrainstorm: BrainstormView = emptyChat;

/** Folds the entries of a read into the view; an entry the view has taken changes nothing. */
export const foldEntries = (view: BrainstormView, entries: ReadonlyArray<StoredEntry>) =>
  entries.reduce(
    (folded, stored) =>
      foldChat(folded, { kind: 'entry', sequence: stored.sequence, entry: stored.entry }),
    view,
  );

export type Row =
  | { readonly kind: 'said'; readonly key: string; readonly text: string }
  | { readonly kind: 'pi'; readonly key: string; readonly text: string }
  | {
      readonly kind: 'tool';
      readonly key: string;
      readonly tool: string;
      readonly target?: string;
      readonly detail?: string;
      readonly state: ToolState;
    }
  | { readonly kind: 'failed'; readonly key: string; readonly reason: string }
  | { readonly kind: 'proposal'; readonly key: string; readonly proposal: Proposal };

/**
 * The rows of the current brainstorm: the owner's messages, Pi's messages, tools and failures,
 * and each proposal as its latest record in the place of its first.
 */
export const rowsOf = (view: BrainstormView): ReadonlyArray<Row> => {
  let rows: Array<Row> = [];
  for (const item of view.items) {
    switch (item.kind) {
      case 'agentMessage':
        rows.push({ kind: 'pi', key: `pi-${item.sequence}`, text: item.text });
        break;
      case 'tool':
        rows.push({
          kind: 'tool',
          key: `tool-${item.sequence}`,
          tool: item.tool,
          ...(item.target === undefined ? {} : { target: item.target }),
          ...(item.detail === undefined ? {} : { detail: item.detail }),
          state: item.state,
        });
        break;
      case 'turnFailed':
        rows.push({ kind: 'failed', key: `failed-${item.sequence}`, reason: item.reason });
        break;
      case 'steered':
        break;
      case 'app': {
        const entry = item.entry;
        if (entry.kind === 'brainstormStarted') rows = [];
        else if (entry.kind === 'said')
          rows.push({ kind: 'said', key: entry.id, text: entry.text });
        else {
          const row: Row = { kind: 'proposal', key: entry.proposal.id, proposal: entry.proposal };
          const at = rows.findIndex((one) => one.key === row.key);
          if (at === -1) rows.push(row);
          else rows[at] = row;
        }
        break;
      }
    }
  }
  return rows;
};

/**
 * The decision the column sends for a proposal: accept it as Pi made it (and send the issue on a
 * mission in Pi's suggested lane, for `send`), or discard it. The proposal's images go with it.
 */
export const decisionFor = (
  proposal: Proposal,
  choice: 'accept' | 'send' | 'discard',
): Decision => {
  if (choice === 'discard') return { _tag: 'Discard' };
  const suggested = proposal.suggestedLane?.lane;
  const lane =
    choice === 'send' && suggested !== undefined && suggested !== 'none' ? { lane: suggested } : {};
  if (proposal.kind === 'issue') {
    return {
      _tag: 'Create',
      issue: { planet: proposal.planet, title: proposal.title, body: proposal.body },
      images: proposal.images,
      ...lane,
    };
  }
  return {
    _tag: 'Apply',
    title: proposal.title,
    body: proposal.body,
    images: proposal.images,
    ...lane,
  };
};
