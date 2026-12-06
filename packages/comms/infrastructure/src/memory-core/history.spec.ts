import { describe, expect, it } from '@effect/vitest';
import { parseHistory } from './history.js';

const RS = '\u001e';
const US = '\u001f';

describe('parseHistory', () => {
  it('reads the commits of git log with their changed files', () => {
    const output = [
      `${RS}bbb${US}2026-12-06T10:00:00+01:00\n\nM\ttodos/disk.md\nA\tnotes/cache.md\n`,
      `${RS}aaa${US}2026-12-05T09:00:00+01:00\n\nA\ttodos/disk.md\nD\tnotes/old.md\n`,
    ].join('');
    expect(parseHistory(output)).toStrictEqual([
      {
        sha: 'bbb',
        at: '2026-12-06T09:00:00.000Z',
        files: [
          { path: 'todos/disk.md', change: 'changed' },
          { path: 'notes/cache.md', change: 'added' },
        ],
      },
      {
        sha: 'aaa',
        at: '2026-12-05T08:00:00.000Z',
        files: [
          { path: 'todos/disk.md', change: 'added' },
          { path: 'notes/old.md', change: 'removed' },
        ],
      },
    ]);
  });

  it('is empty without commits, and skips lines it cannot read', () => {
    expect(parseHistory('')).toStrictEqual([]);
    expect(parseHistory(`${RS}ccc${US}not a time\n\nX\tweird\nM\n`)).toStrictEqual([]);
    expect(parseHistory(`${RS}ddd${US}2026-12-05T09:00:00Z\n\nT\ttodos/a.md\n`)).toStrictEqual([
      {
        sha: 'ddd',
        at: '2026-12-05T09:00:00.000Z',
        files: [{ path: 'todos/a.md', change: 'changed' }],
      },
    ]);
  });
});
