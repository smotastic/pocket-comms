import { describe, expect, it } from 'vitest';
import { applyEvent } from './brainstorm.js';
import { initialState } from './view.js';

describe('a brainstorm event', () => {
  it('leaves the screen as it is where the agent took steering messages', () => {
    const state = { ...initialState, sent: 'Hi', answer: { messages: ['Hello'], streaming: 'Wh' } };

    expect(
      applyEvent(
        state,
        { kind: 'entry', sequence: 3, entry: { kind: 'steered', ids: ['m1'] } },
        new Set(),
      ),
    ).toBe(state);
  });
});
