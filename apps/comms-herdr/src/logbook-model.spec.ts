import { describe, expect, it } from 'vitest';
import { appendOlder, chooseKind, type LogEntry, queryOf } from './logbook-model.js';

const entry = (id: string): LogEntry => ({ id, at: 1, kind: 'missions', text: id });

describe('the logbook in the column', () => {
  it('reads all entries without a filter, or only the chosen kind and planet', () => {
    expect(queryOf({ kind: undefined, planet: undefined })).toEqual({});
    expect(queryOf({ kind: 'missions', planet: 'pocket-home' }, 12)).toEqual({
      kind: 'missions',
      planet: 'pocket-home',
      before: 12,
    });
  });

  it('clears a kind chip chosen again', () => {
    expect(chooseKind(undefined, 'agents')).toBe('agents');
    expect(chooseKind('agents', 'agents')).toBeUndefined();
    expect(chooseKind('agents', 'planets')).toBe('planets');
  });

  it('adds an older page under the shown entries, each entry once', () => {
    expect(
      appendOlder([entry('a'), entry('b')], [entry('b'), entry('c')]).map((one) => one.id),
    ).toEqual(['a', 'b', 'c']);
  });
});
