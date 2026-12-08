import { describe, expect, it } from 'vitest';
import {
  branchOf,
  placeFields,
  canCreate,
  EMPTY_FORM,
  modelOptions,
  requestOf,
  resultLines,
  spaceFor,
  suggestBranch,
  whatHappens,
  withAgent,
  withBranch,
  withTask,
} from './new-task-model.js';

const SETTINGS = {
  claude: {
    choices: [
      { id: 'opus', label: 'Opus' },
      { id: 'sonnet', label: 'Sonnet' },
    ],
    default: 'opus',
  },
  pi: { choices: [{ id: 'openai/gpt-6', label: 'GPT-6 · openai' }] },
};

describe('the branch of a new task', () => {
  it('follows the web app rule', () => {
    expect(suggestBranch('Fix the logbook filter')).toBe('fix/the-logbook-filter');
    expect(suggestBranch('Add a dark mode toggle\nmore lines')).toBe('feat/add-a-dark-mode-toggle');
    expect(suggestBranch('  Café über alles ')).toBe('feat/cafe-uber-alles');
    expect(suggestBranch('Show the week usage of every planet in the herdr hero please')).toBe(
      'feat/show-the-week-usage-of-every-planet-in',
    );
  });

  it('follows the task until the owner edits it', () => {
    const typed = withTask(EMPTY_FORM, 'Fix the logbook filter');
    expect(branchOf(typed)).toBe('fix/the-logbook-filter');
    const edited = withTask(withBranch(typed, 'fix/logbook'), 'Fix the logbook filter for kinds');
    expect(branchOf(edited)).toBe('fix/logbook');
    expect(branchOf(EMPTY_FORM)).toBe('');
  });
});

describe('the request of a new task', () => {
  it('is offered only with a task and a branch', () => {
    expect(canCreate(EMPTY_FORM)).toBe(false);
    expect(canCreate(withTask(EMPTY_FORM, '  \n '))).toBe(false);
    expect(canCreate(withBranch(withTask(EMPTY_FORM, 'Do it'), ' '))).toBe(false);
    expect(canCreate(withTask(EMPTY_FORM, 'Do it'))).toBe(true);
  });

  it('sends the trimmed task, the branch and the agent with a chosen model only', () => {
    const form = withTask(EMPTY_FORM, '  Add search \n');
    expect(requestOf('pocket-comms', form)).toEqual({
      planet: 'pocket-comms',
      task: 'Add search',
      branch: 'feat/add-search',
      agent: { kind: 'claude' },
    });
    expect(
      requestOf('pocket-comms', { ...withAgent(form, 'pi'), model: 'openai/gpt-6' }).agent,
    ).toEqual({ kind: 'pi', model: 'openai/gpt-6' });
    expect(requestOf('pocket-comms', withAgent(form, 'none'))).not.toHaveProperty('agent');
  });

  it('forgets the model when the agent changes', () => {
    const form = { ...withTask(EMPTY_FORM, 'Do it'), model: 'sonnet' };
    expect(withAgent(form, 'pi').model).toBe('');
  });
});

describe('the model choices', () => {
  it('offer Default with what it stands for, then the kind models', () => {
    expect(modelOptions(SETTINGS, 'claude')).toEqual([
      { id: '', label: 'Default · Opus' },
      { id: 'opus', label: 'Opus' },
      { id: 'sonnet', label: 'Sonnet' },
    ]);
    expect(modelOptions(SETTINGS, 'pi')).toEqual([
      { id: '', label: 'Default' },
      { id: 'openai/gpt-6', label: 'GPT-6 · openai' },
    ]);
    expect(modelOptions(undefined, 'claude')).toEqual([{ id: '', label: 'Default' }]);
    expect(modelOptions(SETTINGS, 'none')).toEqual([]);
  });
});

describe('what a new task does', () => {
  it('names the branch, the worktree and the agent', () => {
    const form = withTask(EMPTY_FORM, 'Add search');
    expect(whatHappens('pocket-comms', form, SETTINGS)).toEqual([
      'Branch feat/add-search from the default branch.',
      'A new worktree of pocket-comms, shown as a space in Herdr.',
      'Claude on Default · Opus gets the whole task as its first prompt.',
    ]);
    expect(whatHappens('pocket-comms', withAgent(form, 'none'), SETTINGS)[2]).toBe(
      'No agent starts.',
    );
  });

  it('shows the result with the note of what did not happen', () => {
    const created = {
      workspace: 'wK',
      branch: 'feat/add-search',
      path: '/Users/me/.herdr/worktrees/pocket-comms/feat-add-search',
    };
    expect(resultLines(created)).toEqual([
      'Branch feat/add-search',
      'Worktree /Users/me/.herdr/worktrees/pocket-comms/feat-add-search',
    ]);
    expect(resultLines({ ...created, agent: { ref: 'a', started: true, prompted: true } })[2]).toBe(
      'The agent started and got the task.',
    );
    expect(
      resultLines({
        ...created,
        agent: { ref: 'a', started: true, prompted: false, note: 'The agent waits for an answer.' },
      })[2],
    ).toBe('The agent waits for an answer.');
    expect(
      resultLines({ ...created, agent: { ref: 'a', started: false, prompted: false } })[2],
    ).toBe('The agent did not start.');
  });
});

describe('the space of a new task', () => {
  const space = (id: string, folder: string) => ({ id, folder });
  const created = { workspace: 'wK', path: '/w/feat-a' };

  it('is found by id, by id on another machine, or by folder', () => {
    expect(spaceFor([space('w1', '/x'), space('wK', '/y')], created)).toBe('wK');
    expect(spaceFor([space('homelab/wK', '/y')], created)).toBe('homelab/wK');
    expect(spaceFor([space('w9', '/w/feat-a')], created)).toBe('w9');
    expect(spaceFor([space('awK', '/y')], created)).toBeUndefined();
  });
});

describe('the refused fields', () => {
  it('go under the field they name, the rest above the fields', () => {
    expect(
      placeFields({ branch: 'exists', 'agent.model': 'unknown model', planet: 'unknown planet' }),
    ).toEqual({ shown: { branch: 'exists', model: 'unknown model' }, rest: ['unknown planet'] });
    expect(placeFields({ 'agent.kind': 'no such agent' })).toEqual({
      shown: { agent: 'no such agent' },
      rest: [],
    });
  });
});
