import { describe, expect, it } from 'vitest';
import { decisionFor, emptyBrainstorm, foldEntries, rowsOf } from './brainstorm-model.js';
import type { Proposal, StoredEntry } from './comms.js';

type IssueProposal = Extract<Proposal, { readonly kind: 'issue' }>;

const proposal = (state: IssueProposal['state'] = { _tag: 'open' }): IssueProposal => ({
  type: 'proposal',
  kind: 'issue',
  id: 'p-1',
  at: 3,
  planet: 'pocket-home',
  title: 'Dark mode',
  body: 'A toggle.',
  images: ['k5w3x7q2m4n6p3r2s4t6v5x2z4'],
  attached: [],
  state,
  suggestedLane: { lane: 'hop', reason: 'Small.' },
});

const said = (sequence: number, text: string): StoredEntry => ({
  sequence,
  entry: { kind: 'said', id: `s-${sequence}`, at: sequence, text, images: [] },
});

describe('the brainstorm as the column shows it', () => {
  it('shows the messages, tools, failures and proposals in order', () => {
    const view = foldEntries(emptyBrainstorm, [
      said(1, 'Idea: dark mode'),
      { sequence: 2, entry: { kind: 'toolStarted', callId: 'c1', tool: 'list_planets' } },
      {
        sequence: 3,
        entry: { kind: 'toolFinished', callId: 'c1', isError: false, detail: '3 planets' },
      },
      { sequence: 4, entry: { kind: 'agentMessage', text: 'Which planet?' } },
      { sequence: 5, entry: { kind: 'proposal', proposal: proposal() } },
      { sequence: 6, entry: { kind: 'turnFailed', reason: 'Timed out.' } },
    ]);

    expect(rowsOf(view)).toEqual([
      { kind: 'said', key: 's-1', text: 'Idea: dark mode' },
      { kind: 'tool', key: 'tool-2', tool: 'list_planets', detail: '3 planets', state: 'done' },
      { kind: 'pi', key: 'pi-4', text: 'Which planet?' },
      { kind: 'proposal', key: 'p-1', proposal: proposal() },
      { kind: 'failed', key: 'failed-6', reason: 'Timed out.' },
    ]);
    expect(view.after).toBe(6);
  });

  it('shows a proposal with its latest record in the place of its first', () => {
    const view = foldEntries(emptyBrainstorm, [
      { sequence: 1, entry: { kind: 'proposal', proposal: proposal() } },
      said(2, 'Yes'),
      {
        sequence: 3,
        entry: {
          kind: 'proposal',
          proposal: proposal({ _tag: 'created', number: 12, url: 'http://gitea/issues/12' }),
        },
      },
    ]);

    expect(rowsOf(view).map((row) => row.key)).toEqual(['p-1', 's-2']);
    expect(rowsOf(view)[0]).toMatchObject({ proposal: { state: { _tag: 'created' } } });
  });

  it('drops everything before a new brainstorm', () => {
    const view = foldEntries(emptyBrainstorm, [
      said(1, 'Old'),
      { sequence: 2, entry: { kind: 'brainstormStarted' } },
      said(3, 'New'),
    ]);

    expect(rowsOf(view)).toEqual([{ kind: 'said', key: 's-3', text: 'New' }]);
  });

  it('takes each entry once, so a read that overlaps changes nothing', () => {
    const once = foldEntries(emptyBrainstorm, [said(1, 'Hi')]);
    const twice = foldEntries(once, [said(1, 'Hi'), said(2, 'Again')]);

    expect(rowsOf(twice).map((row) => row.key)).toEqual(['s-1', 's-2']);
    expect(twice.after).toBe(2);
  });
});

describe('the decision on a proposal', () => {
  it('creates the issue as Pi proposed it, with its images, and sends it in the suggested lane', () => {
    const issue = { planet: 'pocket-home', title: 'Dark mode', body: 'A toggle.' };
    const images = ['k5w3x7q2m4n6p3r2s4t6v5x2z4'];

    expect(decisionFor(proposal(), 'accept')).toEqual({ _tag: 'Create', issue, images });
    expect(decisionFor(proposal(), 'send')).toEqual({ _tag: 'Create', issue, images, lane: 'hop' });
    expect(decisionFor(proposal(), 'discard')).toEqual({ _tag: 'Discard' });
  });

  it('applies an edit with its new title and body', () => {
    const edit: Proposal = {
      type: 'proposal',
      kind: 'edit',
      id: 'e-1',
      at: 1,
      planet: 'pocket-comms',
      number: 11,
      url: 'http://gitea/issues/11',
      title: 'Orchestrator mode v2',
      body: 'Edited.',
      base: { title: 'Orchestrator mode', body: 'Old.' },
      images: [],
      attached: [],
      state: { _tag: 'open' },
    };

    expect(decisionFor(edit, 'send')).toEqual({
      _tag: 'Apply',
      title: 'Orchestrator mode v2',
      body: 'Edited.',
      images: [],
    });
  });
});
