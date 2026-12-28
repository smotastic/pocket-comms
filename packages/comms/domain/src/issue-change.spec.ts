import { describe, expect, it } from 'vitest';
import { changedLines, issueChangeSummary } from './issue-change.js';

describe('changedLines', () => {
  it('names the removed and added lines in order, and marks what lies between', () => {
    expect(changedLines('a\nb\nc\nd\ne', 'a\nB\nc\nd\ne\nf')).toEqual(['- b', '+ B', '…', '+ f']);
    expect(changedLines('a\nb\nc', 'a\nc')).toEqual(['- b']);
    expect(changedLines('a\nc', 'a\nb\nc')).toEqual(['+ b']);
  });

  it('is empty for the same lines, whatever their line breaks', () => {
    expect(changedLines('a\nb', 'a\nb')).toEqual([]);
    expect(changedLines('a\r\nb', 'a\nb')).toEqual([]);
  });

  it('shows the whole text when it was or becomes empty', () => {
    expect(changedLines('', 'a\nb')).toEqual(['+ a', '+ b']);
    expect(changedLines('a\nb', '')).toEqual(['- a', '- b']);
  });

  it('shows all changed lines as removed, then added, when they are too many to match', () => {
    const before = Array.from({ length: 2_000 }, (_, at) => `old ${at}`);
    const after = before.map((line, at) => (at === 1_000 ? line : `new ${at}`));
    expect(changedLines(before.join('\n'), after.join('\n'))).toEqual([
      ...before.map((line) => `- ${line}`),
      ...after.map((line) => `+ ${line}`),
    ]);
  });
});

describe('issueChangeSummary', () => {
  const before = { title: 'Fix the header', body: 'a\nb' };

  it('names only the parts that change', () => {
    expect(issueChangeSummary('app #7', before, { ...before, title: 'Fix it' })).toBe(
      'Change app #7 "Fix the header":\nNew title: "Fix it"',
    );
    expect(issueChangeSummary('app #7', before, { ...before, body: 'a' })).toBe(
      'Change app #7 "Fix the header":\nDescription:\n- b',
    );
  });

  it('is none when nothing changes', () => {
    expect(issueChangeSummary('app #7', before, { ...before, body: 'a\r\nb' })).toBeUndefined();
  });
});
