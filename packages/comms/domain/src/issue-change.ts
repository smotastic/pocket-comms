import type { IssueText } from './brainstorm.js';

// How a change of an issue reads on an approval card: the owner sees only what would change.

/** The most line pairs that are compared; a larger change shows as all removed, then all added. */
const MAX_COMPARED = 1_000_000;

const linesOf = (text: string): ReadonlyArray<string> =>
  text === '' ? [] : text.split(/\r\n|\r|\n/u);

/** The longest common subsequence of each pair of ends: `at(i, j)` for `before[i..]`, `after[j..]`. */
const commonLengths = (before: ReadonlyArray<string>, after: ReadonlyArray<string>) => {
  const width = after.length + 1;
  const table = new Uint32Array((before.length + 1) * width);
  const at = (i: number, j: number) => table[i * width + j] ?? 0;
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        before[i] === after[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  return at;
};

/**
 * The lines that differ, in order: removed ones start with `- `, added ones with `+ `, and `…`
 * stands for the equal lines between two changes. The kind of line break does not count.
 */
export const changedLines = (before: string, after: string): ReadonlyArray<string> => {
  const old = linesOf(before);
  const next = linesOf(after);
  const shorter = Math.min(old.length, next.length);
  let start = 0;
  while (start < shorter && old[start] === next[start]) start += 1;
  let end = 0;
  while (end < shorter - start && old[old.length - 1 - end] === next[next.length - 1 - end]) {
    end += 1;
  }
  const removed = old.slice(start, old.length - end);
  const added = next.slice(start, next.length - end);
  if (removed.length * added.length > MAX_COMPARED) {
    return [...removed.map((line) => `- ${line}`), ...added.map((line) => `+ ${line}`)];
  }

  const common = commonLengths(removed, added);
  const changes: Array<string> = [];
  let skipped = false;
  const push = (line: string) => {
    if (skipped && changes.length > 0) changes.push('…');
    skipped = false;
    changes.push(line);
  };
  let i = 0;
  let j = 0;
  while (i < removed.length || j < added.length) {
    if (i < removed.length && j < added.length && removed[i] === added[j]) {
      skipped = true;
      i += 1;
      j += 1;
    } else if (j >= added.length || (i < removed.length && common(i + 1, j) >= common(i, j + 1))) {
      push(`- ${removed[i] ?? ''}`);
      i += 1;
    } else {
      push(`+ ${added[j] ?? ''}`);
      j += 1;
    }
  }
  return changes;
};

/** What the change of the issue `name` does to its title and description; none when nothing. */
export const issueChangeSummary = (
  name: string,
  before: IssueText,
  after: IssueText,
): string | undefined => {
  const description = changedLines(before.body, after.body);
  const parts = [
    ...(before.title === after.title ? [] : [`New title: "${after.title}"`]),
    ...(description.length === 0 ? [] : ['Description:', ...description]),
  ];
  return parts.length === 0
    ? undefined
    : [`Change ${name} "${before.title}":`, ...parts].join('\n');
};
