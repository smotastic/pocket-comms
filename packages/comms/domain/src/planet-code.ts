import * as Result from 'effect/Result';
import { InvalidInputError } from './errors.js';

// The rules of the brainstorm's code reading (spec 054): which paths Pi may name, which paths may
// hold secrets and are never shown, and how much of a planet's code one tool call answers.

/** A tool call lists at most this many files (requirement 15). */
export const MAX_LISTED_FILES = 500;

/** git stops a search after this many matches, before the deny-list and the cut. */
export const MAX_RAW_MATCHES = 1_000;

/** A search answers at most this many matches (requirement 16). */
export const MAX_MATCHES = 50;

/** A match shows at most this many characters of its line. */
export const MAX_MATCH_TEXT = 300;

/** A search pattern has at most this many characters. */
export const MAX_PATTERN = 200;

/** A read answers at most this many lines (requirement 17). */
export const MAX_READ_LINES = 400;

/** A read answers at most this many characters. */
export const MAX_READ_CHARS = 20_000;

/** A larger file is not read (requirement 13). */
export const MAX_CODE_FILE_BYTES = 1_000_000;

/** A file with a NUL byte in this many first bytes is binary (requirement 12). */
const BINARY_PROBE = 8_000;

/** The commit the code tools read in a turn, and why it may not be current. */
export interface CodeRevision {
  /** Such as `origin/master`, or `HEAD` for a planet without `origin`. */
  readonly ref: string;
  /** The full hash. */
  readonly commit: string;
  /** Set when the fetch failed or the planet has no default branch on `origin`. */
  readonly note?: string | undefined;
}

/** A committed regular file of the inspected commit. */
export interface CodeFile {
  readonly path: string;
}

/** One line a search found. */
export interface CodeMatch {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

/** What git found at a path of the inspected commit. */
export type CodeFileRead =
  /** Not in the commit, or a folder or a submodule. */
  | { readonly _tag: 'missing' }
  | { readonly _tag: 'symlink' }
  | { readonly _tag: 'tooLarge'; readonly size: number }
  | { readonly _tag: 'content'; readonly bytes: Uint8Array };

const invalid = (field: string, message: string) =>
  Result.fail(new InvalidInputError({ issues: [{ field, message }] }));

/**
 * A path relative to the planet's root (requirement 9). A folder may be empty for the root and
 * loses a trailing `/`. The answer is a literal path: git gets it after `--` as a literal pathspec.
 */
export const parseCodePath = (
  input: string,
  field: 'path' | 'folder',
): Result.Result<string, InvalidInputError> => {
  const path = field === 'folder' ? input.replace(/\/+$/u, '') : input;
  if (path === '') {
    return field === 'folder' ? Result.succeed('') : invalid(field, 'Name a file of the planet.');
  }
  if (path.startsWith('/')) return invalid(field, 'The path must be relative to the planet root.');
  if (path.includes('\\') || path.includes('\u0000')) {
    return invalid(field, 'The path must use / between its parts.');
  }
  if (path.split('/').some((part) => part === '' || part === '.' || part === '..')) {
    return invalid(field, 'The path may not have empty, . or .. parts.');
  }
  return Result.succeed(path);
};

const deniedPart = (part: string) =>
  part === '.env' ||
  part.startsWith('.env.') ||
  part.endsWith('.pem') ||
  part.endsWith('.key') ||
  part.endsWith('.p12') ||
  part.endsWith('.pfx') ||
  part.startsWith('id_rsa') ||
  part.startsWith('id_ed25519') ||
  part.includes('credentials') ||
  part.includes('secret') ||
  part === '.npmrc' ||
  part === '.netrc';

/** Whether a part of the path, without case, names a file that may hold secrets (requirement 10). */
export const isDeniedPath = (path: string): boolean =>
  path
    .toLowerCase()
    .split('/')
    .some((part) => deniedPart(part));

/** A search pattern: not empty and at most `MAX_PATTERN` characters (requirement 16). */
export const parseSearchPattern = (pattern: string): Result.Result<string, InvalidInputError> =>
  pattern.trim() === ''
    ? invalid('pattern', 'Give a pattern to search for.')
    : pattern.length > MAX_PATTERN
      ? invalid('pattern', `The pattern may have at most ${MAX_PATTERN} characters.`)
      : Result.succeed(pattern);

/** Whether the first 8,000 bytes hold a NUL byte, as git decides a file is binary. */
export const isBinary = (bytes: Uint8Array): boolean => bytes.subarray(0, BINARY_PROBE).includes(0);

/** The commit as the outputs name it. */
export const shortCommit = (commit: string): string => commit.slice(0, 12);

/** The lines of a file a read answers, numbered. */
export interface Excerpt {
  readonly fromLine: number;
  /** The last line answered; `fromLine - 1` when none is. */
  readonly toLine: number;
  readonly lineCount: number;
  /** Whether the file has lines after `toLine`. */
  readonly more: boolean;
  /** One `<number>: <line>` per line. */
  readonly text: string;
}

/**
 * The lines `fromLine` to `toLine` of a text, at most `MAX_READ_LINES` lines and
 * `MAX_READ_CHARS` characters (requirement 17). A line longer than the limit is cut.
 */
export const excerptLines = (
  text: string,
  fromLine = 1,
  toLine?: number,
): Result.Result<Excerpt, InvalidInputError> => {
  const lines = text === '' ? [] : text.replace(/\n$/u, '').split('\n');
  const lineCount = lines.length;
  if (fromLine < 1) return invalid('fromLine', 'Lines start at 1.');
  if (toLine !== undefined && toLine < fromLine) {
    return invalid('toLine', 'toLine must not be before fromLine.');
  }
  if (fromLine > Math.max(lineCount, 1)) {
    return invalid('fromLine', `The file has ${lineCount} lines.`);
  }
  const last = Math.min(toLine ?? lineCount, lineCount, fromLine + MAX_READ_LINES - 1);
  const shown: Array<string> = [];
  let length = 0;
  let lineCut = false;
  for (let number = fromLine; number <= last; number++) {
    const line = `${number}: ${lines[number - 1] ?? ''}`;
    const added = (shown.length === 0 ? 0 : 1) + line.length;
    if (length + added > MAX_READ_CHARS) {
      if (shown.length === 0) {
        shown.push(line.slice(0, MAX_READ_CHARS));
        lineCut = true;
      }
      break;
    }
    shown.push(line);
    length += added;
  }
  const end = fromLine + shown.length - 1;
  return Result.succeed({
    fromLine,
    toLine: end,
    lineCount,
    more: end < lineCount || lineCut,
    text: shown.join('\n'),
  });
};

/** The first `limit` items, how many there are, and whether some are left out. */
export const cutList = <A>(
  items: ReadonlyArray<A>,
  limit: number,
): { readonly items: ReadonlyArray<A>; readonly total: number; readonly cut: boolean } => ({
  items: items.slice(0, limit),
  total: items.length,
  cut: items.length > limit,
});

/**
 * The first `MAX_MATCHES` matches with each line cut to `MAX_MATCH_TEXT` characters; cut when
 * there were more or git already stopped early.
 */
export const cutMatches = (
  matches: ReadonlyArray<CodeMatch>,
  stoppedEarly: boolean,
): { readonly matches: ReadonlyArray<CodeMatch>; readonly cut: boolean } => ({
  matches: matches
    .slice(0, MAX_MATCHES)
    .map((match) => ({ ...match, text: match.text.slice(0, MAX_MATCH_TEXT) })),
  cut: stoppedEarly || matches.length > MAX_MATCHES,
});
