import { describe, expect, it } from '@effect/vitest';
import * as Result from 'effect/Result';
import {
  cutList,
  cutMatches,
  excerptLines,
  isBinary,
  isDeniedPath,
  MAX_LISTED_FILES,
  MAX_MATCHES,
  MAX_MATCH_TEXT,
  MAX_PATTERN,
  MAX_READ_CHARS,
  MAX_READ_LINES,
  parseCodePath,
  parseSearchPattern,
  shortCommit,
} from './planet-code.js';

const success = <A, E>(result: Result.Result<A, E>): A => {
  if (Result.isFailure(result))
    throw new Error(`expected a success, got ${String(result.failure)}`);
  return result.success;
};

describe('parseCodePath', () => {
  it('takes a relative path with / as its separator', () => {
    expect(success(parseCodePath('src/sound/identify.ts', 'path'))).toBe('src/sound/identify.ts');
    expect(success(parseCodePath('README.md', 'path'))).toBe('README.md');
  });

  it('takes an empty folder as the root and drops a trailing / of a folder', () => {
    expect(success(parseCodePath('', 'folder'))).toBe('');
    expect(success(parseCodePath('apps/web/', 'folder'))).toBe('apps/web');
  });

  it('refuses an empty file path and a trailing / of a file path', () => {
    expect(Result.isFailure(parseCodePath('', 'path'))).toBe(true);
    expect(Result.isFailure(parseCodePath('src/', 'path'))).toBe(true);
  });

  it.each([
    '/etc/passwd',
    '../other/file',
    'src/../../x',
    './src/main.ts',
    'src/./main.ts',
    'src//main.ts',
    'src\\main.ts',
    'src/main\u0000.ts',
  ])('refuses %j', (path) => {
    const parsed = parseCodePath(path, 'path');
    expect(Result.isFailure(parsed)).toBe(true);
    if (Result.isFailure(parsed)) expect(parsed.failure.issues[0]?.field).toBe('path');
  });

  it('names the folder field when a folder is refused', () => {
    const parsed = parseCodePath('../up', 'folder');
    expect(Result.isFailure(parsed) && parsed.failure.issues[0]?.field).toBe('folder');
  });

  it('keeps a path that only looks like a git option or pathspec magic, as a literal path', () => {
    expect(success(parseCodePath('--output=x', 'path'))).toBe('--output=x');
    expect(success(parseCodePath(':(glob)*', 'path'))).toBe(':(glob)*');
  });
});

describe('isDeniedPath', () => {
  it.each([
    '.env',
    'config/.env.production',
    'deploy/secrets.yaml',
    'certs/server.pem',
    'tls/server.key',
    'keys/cert.p12',
    'keys/cert.pfx',
    'home/id_rsa',
    'home/id_rsa.pub',
    'home/id_ed25519',
    'aws/credentials',
    'src/Credentials.ts',
    'my-secret/readme.md',
    'SECRET.txt',
    '.npmrc',
    'packages/x/.netrc',
    'Config/.ENV',
  ])('denies %j', (path) => {
    expect(isDeniedPath(path)).toBe(true);
  });

  it.each([
    'src/keyboard.ts',
    'src/key.ts',
    'docs/environment.md',
    '.envrc.example.md',
    'src/env.ts',
    'README.md',
    'npmrc.md',
  ])('allows %j', (path) => {
    expect(isDeniedPath(path)).toBe(false);
  });
});

describe('parseSearchPattern', () => {
  it('takes a pattern of up to the limit', () => {
    expect(success(parseSearchPattern('birdnet|classify'))).toBe('birdnet|classify');
    expect(success(parseSearchPattern('x'.repeat(MAX_PATTERN)))).toHaveLength(MAX_PATTERN);
  });

  it('refuses an empty pattern and one over the limit', () => {
    expect(Result.isFailure(parseSearchPattern(''))).toBe(true);
    expect(Result.isFailure(parseSearchPattern('   '))).toBe(true);
    expect(Result.isFailure(parseSearchPattern('x'.repeat(MAX_PATTERN + 1)))).toBe(true);
  });
});

describe('isBinary', () => {
  it('finds a NUL byte in the first 8,000 bytes', () => {
    expect(isBinary(new Uint8Array([0x89, 0x50, 0x00, 0x47]))).toBe(true);
    expect(isBinary(new TextEncoder().encode('const a = 1;\n'))).toBe(false);
  });

  it('looks no further than the first 8,000 bytes', () => {
    const bytes = new Uint8Array(9_000).fill(0x61);
    bytes[8_500] = 0;
    expect(isBinary(bytes)).toBe(false);
  });
});

describe('shortCommit', () => {
  it('keeps the first 12 characters', () => {
    expect(shortCommit('0123456789abcdef0123456789abcdef01234567')).toBe('0123456789ab');
  });
});

const numbered = (count: number) =>
  Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n') + '\n';

describe('excerptLines', () => {
  it('answers the first lines with their numbers, the line count and whether more follow', () => {
    const excerpt = success(excerptLines(numbered(1_000)));
    expect(excerpt.fromLine).toBe(1);
    expect(excerpt.toLine).toBe(MAX_READ_LINES);
    expect(excerpt.lineCount).toBe(1_000);
    expect(excerpt.more).toBe(true);
    expect(excerpt.text.split('\n')[0]).toBe('1: line 1');
    expect(excerpt.text.split('\n')).toHaveLength(MAX_READ_LINES);
  });

  it('answers a range', () => {
    const excerpt = success(excerptLines(numbered(10), 3, 5));
    expect(excerpt).toEqual({
      fromLine: 3,
      toLine: 5,
      lineCount: 10,
      more: true,
      text: '3: line 3\n4: line 4\n5: line 5',
    });
  });

  it('stops at the end of the file', () => {
    const excerpt = success(excerptLines(numbered(10), 8, 50));
    expect(excerpt.toLine).toBe(10);
    expect(excerpt.more).toBe(false);
  });

  it('counts a last line without a newline', () => {
    expect(success(excerptLines('a\nb')).lineCount).toBe(2);
  });

  it('answers an empty file', () => {
    expect(success(excerptLines(''))).toEqual({
      fromLine: 1,
      toLine: 0,
      lineCount: 0,
      more: false,
      text: '',
    });
  });

  it('stops before the character limit', () => {
    const long = Array.from({ length: 100 }, () => 'y'.repeat(1_000)).join('\n');
    const excerpt = success(excerptLines(long));
    expect(excerpt.text.length).toBeLessThanOrEqual(MAX_READ_CHARS);
    expect(excerpt.toLine).toBeLessThan(100);
    expect(excerpt.more).toBe(true);
  });

  it('cuts one line longer than the character limit', () => {
    const excerpt = success(excerptLines('z'.repeat(MAX_READ_CHARS * 2)));
    expect(excerpt.text.length).toBeLessThanOrEqual(MAX_READ_CHARS);
    expect(excerpt.toLine).toBe(1);
    expect(excerpt.more).toBe(true);
  });

  it('refuses a start beyond the end and an end before the start', () => {
    expect(Result.isFailure(excerptLines(numbered(10), 11))).toBe(true);
    expect(Result.isFailure(excerptLines(numbered(10), 5, 4))).toBe(true);
    expect(Result.isFailure(excerptLines(numbered(10), 0))).toBe(true);
  });
});

describe('cutList', () => {
  it('keeps up to the limit and says how many there are', () => {
    const paths = Array.from({ length: 700 }, (_, index) => `f${index}`);
    expect(cutList(paths, MAX_LISTED_FILES)).toEqual({
      items: paths.slice(0, MAX_LISTED_FILES),
      total: 700,
      cut: true,
    });
    expect(cutList(['a'], MAX_LISTED_FILES)).toEqual({ items: ['a'], total: 1, cut: false });
  });
});

describe('cutMatches', () => {
  const match = (line: number, text = 'hit') => ({ path: 'src/a.ts', line, text });

  it('keeps up to 50 matches and cuts each line', () => {
    const matches = Array.from({ length: 80 }, (_, index) => match(index + 1));
    const cut = cutMatches(matches, false);
    expect(cut.matches).toHaveLength(MAX_MATCHES);
    expect(cut.cut).toBe(true);
    const long = cutMatches([match(1, 'w'.repeat(MAX_MATCH_TEXT + 50))], false);
    expect(long.matches[0]?.text).toHaveLength(MAX_MATCH_TEXT);
    expect(long.cut).toBe(false);
  });

  it('says the matches are cut when git stopped early', () => {
    expect(cutMatches([match(1)], true).cut).toBe(true);
  });
});
