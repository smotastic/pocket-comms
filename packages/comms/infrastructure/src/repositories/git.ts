import { RepositoryGitError, RepositoriesOutbound } from '@pocket-comms/comms-application';
import {
  MAX_RAW_MATCHES,
  type CodeFile,
  type CodeMatch,
  type CodeRevision,
  type Repository,
  type Worktree,
} from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';

export interface GitOptions {
  /** The folder whose direct child folders are the planets, or how to read it at each use. */
  readonly root: string | (() => string);
  /** The folder that holds the new worktrees, one per planet (ADR 0015), or how to read it. */
  readonly worktreesRoot: string | (() => string);
  /** How long a fetch may take. Default 60 seconds. */
  readonly fetchTimeoutMs?: number;
  /**
   * How long removing a worktree may take. It deletes the whole folder, `node_modules` too, so
   * the default is 5 minutes.
   */
  readonly removeTimeoutMs?: number;
  /** How long a code search may take (spec 054). Default 10 seconds. */
  readonly searchTimeoutMs?: number;
}

interface GitResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

// The variables that tell git which repository to use. A process started from a git hook
// inherits them, and they win over `cwd`, so git would work on that other repository.
const REPOSITORY_VARIABLES = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_NAMESPACE',
  'GIT_PREFIX',
  'GIT_QUARANTINE_PATH',
  'GIT_CEILING_DIRECTORIES',
  'GIT_DISCOVERY_ACROSS_FILESYSTEM',
];

/**
 * The environment git runs with: `env` without the variables that pick a repository, so git
 * works in its `cwd`, and with prompts off, so it never waits for a password.
 */
export const gitEnvironment = (
  env: Record<string, string | undefined>,
): Record<string, string | undefined> => {
  const clean: Record<string, string | undefined> = { ...env, GIT_TERMINAL_PROMPT: '0' };
  for (const name of REPOSITORY_VARIABLES) delete clean[name];
  return clean;
};

// Runs git with an argument array, never through a shell.
const git = (cwd: string, args: ReadonlyArray<string>, timeout: number) =>
  Effect.callback<GitResult>((resume) => {
    const child = execFile(
      'git',
      [...args],
      { cwd, timeout, env: gitEnvironment(process.env) },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : Number.NaN;
        // A git stopped for its time limit may have written nothing to say why.
        const reason =
          error?.killed === true ? `git ran out of time after ${timeout} ms.` : error?.message;
        resume(Effect.succeed({ code, stdout, stderr: stderr || (reason ?? '') }));
      },
    );
    return Effect.sync(() => void child.kill());
  });

interface RawGitResult {
  readonly code: number;
  readonly stdout: Buffer;
  readonly stderr: string;
  /** git ran out of time. */
  readonly timedOut: boolean;
  /** git wrote more than `maxBuffer`; `stdout` holds what came before. */
  readonly overflow: boolean;
}

// Runs git with an argument array, never through a shell, keeping its output as bytes and
// bounded by `maxBuffer`: the code tools read files and searches of any size (spec 054).
const gitRaw = (cwd: string, args: ReadonlyArray<string>, timeout: number, maxBuffer: number) =>
  Effect.callback<RawGitResult>((resume) => {
    const child = execFile(
      'git',
      [...args],
      { cwd, timeout, maxBuffer, encoding: 'buffer', env: gitEnvironment(process.env) },
      (error, stdout, stderr) => {
        const overflow = error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
        const timedOut = !overflow && error?.killed === true;
        // A git stopped for its time limit or its output may have written nothing to say why.
        const reason = timedOut
          ? `git ran out of time after ${timeout} ms.`
          : overflow
            ? 'git wrote more than its output limit.'
            : error?.message;
        resume(
          Effect.succeed({
            code: error === null ? 0 : typeof error.code === 'number' ? error.code : Number.NaN,
            stdout,
            stderr: stderr.toString('utf-8') || (reason ?? ''),
            timedOut,
            overflow,
          }),
        );
      },
    );
    return Effect.sync(() => void child.kill());
  });

const isDirectory = (path: string) => existsSync(path) && statSync(path).isDirectory();

const lastLine = (text: string) => text.trim().split('\n').at(-1)?.trim() ?? '';

// `git worktree list --porcelain`: one block per worktree, separated by a blank line, with a
// `worktree <path>` line and a `branch refs/heads/<name>` line unless it is detached.
const parseWorktrees = (porcelain: string): ReadonlyArray<Worktree> =>
  porcelain
    .split(/\n\s*\n/u)
    .map((block) => block.split('\n'))
    .flatMap((lines) => {
      const path = lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length);
      const ref = lines.find((line) => line.startsWith('branch '))?.slice('branch '.length);
      if (path === undefined) return [];
      return [
        {
          path,
          branch:
            ref?.startsWith('refs/heads/') === true ? ref.slice('refs/heads/'.length) : undefined,
        },
      ];
    });

const valueOf = (value: string | (() => string)) => (typeof value === 'function' ? value() : value);

/** The git repositories directly below `root`, and git run in them with argument arrays. */
export const layerGit = ({
  root,
  worktreesRoot,
  fetchTimeoutMs = 60_000,
  removeTimeoutMs = 300_000,
  searchTimeoutMs = 10_000,
}: GitOptions) => {
  const quick = 10_000;

  const run = (planet: Repository, args: ReadonlyArray<string>, timeout = quick) =>
    git(planet.path, args, timeout);

  const failed = (planet: Repository, reason: string) =>
    new RepositoryGitError({ planet: planet.name, reason });

  const list = Effect.promise(async (): Promise<ReadonlyArray<Repository>> => {
    const resolved = await realpath(valueOf(root)).catch(() => undefined);
    if (resolved === undefined) return [];
    const entries = await readdir(resolved, { withFileTypes: true }).catch(() => []);
    return entries
      .filter((entry) => entry.isDirectory() && isDirectory(join(resolved, entry.name, '.git')))
      .map((entry) => ({ name: entry.name, path: join(resolved, entry.name) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }).pipe(Effect.withSpan('Planets.list'));

  // As `list` sees them: a plain folder name (no slash, `.` or `..`), a real folder (no symbolic
  // link) with a `.git` folder, written in the folder's own letter case (macOS ignores case).
  const named = (names: ReadonlyArray<string>) =>
    Effect.promise(async (): Promise<ReadonlyArray<Repository>> => {
      const resolved = await realpath(valueOf(root)).catch(() => undefined);
      if (resolved === undefined) return [];
      const found = await Promise.all(
        [...new Set(names)]
          .filter((name) => name !== '.' && name !== '..' && !/[/\\]/u.test(name))
          .map(async (name) => {
            const path = join(resolved, name);
            const entry = await lstat(path).catch(() => undefined);
            if (entry?.isDirectory() !== true || !isDirectory(join(path, '.git'))) return [];
            const real = await realpath(path).catch(() => undefined);
            return real === path ? [{ name, path }] : [];
          }),
      );
      return found.flat().sort((a, b) => a.name.localeCompare(b.name));
    }).pipe(Effect.withSpan('Planets.named'));

  const isValidBranchName = (planet: Repository, branch: string) =>
    run(planet, ['check-ref-format', '--branch', branch]).pipe(
      Effect.map((result) => result.code === 0),
      Effect.withSpan('Planets.isValidBranchName'),
    );

  const exists = (planet: Repository, ref: string) =>
    run(planet, ['show-ref', '--verify', '--quiet', ref]).pipe(
      Effect.map((result) => result.code === 0),
    );

  // `origin/HEAD` names the default branch; a clone has it, other repositories may not, so the
  // remote is asked then.
  const remoteHead = (planet: Repository) =>
    Effect.gen(function* () {
      const local = yield* run(planet, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
      if (local.code === 0 && local.stdout.trim() !== '') return local.stdout.trim();
      const remote = yield* run(
        planet,
        ['ls-remote', '--symref', 'origin', 'HEAD'],
        fetchTimeoutMs,
      );
      const match = /^ref: refs\/heads\/(\S+)\s+HEAD$/mu.exec(remote.stdout);
      if (remote.code !== 0 || match?.[1] === undefined) return undefined;
      const base = `origin/${match[1]}`;
      return (yield* exists(planet, `refs/remotes/${base}`)) ? base : undefined;
    });

  const defaultBase = (planet: Repository) =>
    Effect.gen(function* () {
      const fetched = yield* run(planet, ['fetch', '--prune', 'origin'], fetchTimeoutMs);
      if (fetched.code !== 0) {
        return yield* failed(planet, `git fetch failed: ${lastLine(fetched.stderr)}`);
      }
      const base = yield* remoteHead(planet);
      if (base === undefined) {
        return yield* failed(planet, 'origin has no default branch.');
      }
      return base;
    }).pipe(Effect.withSpan('Planets.defaultBase'));

  // ---- Releases (spec 036) ------------------------------------------------------------------

  const fetchTags = (planet: Repository) =>
    Effect.gen(function* () {
      const fetched = yield* run(planet, ['fetch', '--tags', '--force', 'origin'], fetchTimeoutMs);
      if (fetched.code !== 0) {
        return yield* failed(planet, `git fetch --tags failed: ${lastLine(fetched.stderr)}`);
      }
    }).pipe(Effect.withSpan('Planets.fetchTags'));

  const tags = (planet: Repository) =>
    Effect.gen(function* () {
      const listed = yield* run(planet, ['tag', '--list']);
      if (listed.code !== 0)
        return yield* failed(planet, `git tag failed: ${lastLine(listed.stderr)}`);
      return listed.stdout.split('\n').filter((line) => line !== '');
    });

  const tagsContaining = (planet: Repository, commit: string) =>
    Effect.gen(function* () {
      const listed = yield* run(planet, ['tag', '--list', `--contains=${commit}`]);
      if (listed.code !== 0) {
        return yield* failed(planet, `git tag --contains failed: ${lastLine(listed.stderr)}`);
      }
      return listed.stdout.split('\n').filter((line) => line !== '');
    });

  const commitOf = (planet: Repository, ref: string) =>
    Effect.gen(function* () {
      const parsed = yield* run(planet, [
        'rev-parse',
        '--verify',
        '--end-of-options',
        `${ref}^{commit}`,
      ]);
      const sha = parsed.stdout.trim();
      if (parsed.code !== 0 || sha === '') return yield* failed(planet, `${ref} names no commit.`);
      return sha;
    });

  // One record per commit: the separators never occur in a subject, a body or a path.
  const RECORD = '\u001e';
  const FIELD = '\u001f';

  const commits = (planet: Repository, from: string | undefined, to: string) =>
    Effect.gen(function* () {
      const range = from === undefined ? to : `${from}..${to}`;
      const logged = yield* run(
        planet,
        [
          'log',
          '--reverse',
          '--no-merges',
          '--name-only',
          `--format=${RECORD}%s${FIELD}%b${FIELD}`,
          '--end-of-options',
          range,
        ],
        fetchTimeoutMs,
      );
      if (logged.code !== 0)
        return yield* failed(planet, `git log failed: ${lastLine(logged.stderr)}`);
      return logged.stdout
        .split(RECORD)
        .filter((record) => record.trim() !== '')
        .map((record) => {
          const [subject = '', body = '', names = ''] = record.split(FIELD);
          return {
            subject: subject.trim(),
            body: body.trim(),
            files: names.split('\n').filter((line) => line.trim() !== ''),
          };
        });
    });

  const branchExists = (planet: Repository, branch: string) =>
    Effect.gen(function* () {
      if (yield* exists(planet, `refs/heads/${branch}`)) return true;
      return yield* exists(planet, `refs/remotes/origin/${branch}`);
    }).pipe(Effect.withSpan('Planets.branchExists'));

  const originUrl = (planet: Repository) =>
    run(planet, ['remote', 'get-url', 'origin']).pipe(
      Effect.map((result) =>
        result.code === 0 && result.stdout.trim() !== ''
          ? Option.some(result.stdout.trim())
          : Option.none(),
      ),
      Effect.withSpan('Planets.originUrl'),
    );

  const worktrees = (planet: Repository) =>
    Effect.gen(function* () {
      const listed = yield* run(planet, ['worktree', 'list', '--porcelain']);
      if (listed.code !== 0) {
        return yield* failed(planet, `git worktree list failed: ${lastLine(listed.stderr)}`);
      }
      return parseWorktrees(listed.stdout);
    }).pipe(Effect.withSpan('Planets.worktrees'));

  // Untracked files count: removing the worktree would delete them too.
  const hasChanges = (planet: Repository, path: string) =>
    Effect.gen(function* () {
      const status = yield* git(path, ['status', '--porcelain', '--untracked-files=all'], quick);
      if (status.code !== 0) {
        return yield* failed(planet, `git status failed: ${lastLine(status.stderr)}`);
      }
      return status.stdout.trim() !== '';
    }).pipe(Effect.withSpan('Planets.hasChanges'));

  // The folder is named as Herdr names it, the branch with `-` for `/`, so the worktrees of
  // both live side by side.
  const addWorktree = (
    planet: Repository,
    request: { readonly branch: string; readonly base: string },
  ) =>
    Effect.gen(function* () {
      const path = join(valueOf(worktreesRoot), planet.name, request.branch.replaceAll('/', '-'));
      const added = yield* run(planet, [
        'worktree',
        'add',
        '--quiet',
        '-b',
        request.branch,
        path,
        request.base,
      ]);
      if (added.code !== 0) {
        return yield* failed(planet, `git worktree add failed: ${lastLine(added.stderr)}`);
      }
      return { path, branch: request.branch };
    }).pipe(Effect.withSpan('Planets.addWorktree'));

  const removeWorktree = (planet: Repository, path: string, force: boolean) =>
    Effect.gen(function* () {
      // A removal stopped halfway leaves a half-deleted folder, so a caller that stops waiting,
      // such as a phone that drops the request, does not stop it.
      const removed = yield* Effect.uninterruptible(
        run(planet, ['worktree', 'remove', ...(force ? ['--force'] : []), path], removeTimeoutMs),
      );
      if (removed.code !== 0) {
        return yield* failed(planet, `git worktree remove failed: ${lastLine(removed.stderr)}`);
      }
    }).pipe(Effect.withSpan('Planets.removeWorktree'));

  // ---- Code reading (spec 054) --------------------------------------------------------------
  // Only git objects of a resolved commit are read, never the working tree. Paths reach git only
  // after `--` and as literal pathspecs, and the pattern only after `-e`, so no input of Pi can
  // become a git option, a revision or pathspec magic.

  const headRevision = (planet: Repository, note: string) =>
    Effect.map(commitOf(planet, 'HEAD'), (commit): CodeRevision => ({ ref: 'HEAD', commit, note }));

  const codeRevision = (planet: Repository, fetch: boolean) =>
    Effect.gen(function* () {
      if (Option.isNone(yield* originUrl(planet))) {
        return yield* headRevision(
          planet,
          'This planet has no origin remote, so its local HEAD is read.',
        );
      }
      let note: string | undefined;
      if (fetch) {
        const fetched = yield* run(planet, ['fetch', '--prune', 'origin'], fetchTimeoutMs);
        if (fetched.code !== 0) {
          note = `The fetch failed (${lastLine(fetched.stderr) || 'no reason given'}), so the code may be out of date.`;
        }
      }
      const base = yield* remoteHead(planet);
      if (base === undefined) {
        return yield* headRevision(
          planet,
          'origin has no known default branch here, so the local HEAD is read.',
        );
      }
      const commit = yield* commitOf(planet, base);
      return note === undefined ? { ref: base, commit } : { ref: base, commit, note };
    }).pipe(Effect.withSpan('Planets.codeRevision'));

  const LIST_BUFFER = 32 * 1024 * 1024;

  // The commit always comes from `codeRevision`; a full hash can never be an option or a
  // `<rev>:<path>`.
  const checkCommit = (planet: Repository, commit: string) =>
    /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/u.test(commit)
      ? Effect.void
      : Effect.fail(failed(planet, 'The commit must be a full hash.'));
  const SEARCH_BUFFER = 8 * 1024 * 1024;

  // `ls-tree -z`: `<mode> <type> <object>[ <size>]\t<path>` records, each ended by NUL.
  const parseTree = (output: Buffer) =>
    output
      .toString('utf-8')
      .split('\u0000')
      .filter((record) => record !== '')
      .flatMap((record) => {
        const tab = record.indexOf('\t');
        if (tab < 0) return [];
        const [mode = '', type = '', object = '', size = ''] = record
          .slice(0, tab)
          .trim()
          .split(/\s+/u);
        return [{ mode, type, object, size, path: record.slice(tab + 1) }];
      });

  const isRegular = (mode: string) => mode === '100644' || mode === '100755';

  const listCodeFiles = (planet: Repository, commit: string, folder: string) =>
    Effect.gen(function* () {
      yield* checkCommit(planet, commit);
      const listed = yield* gitRaw(
        planet.path,
        [
          '--literal-pathspecs',
          'ls-tree',
          '-r',
          '-z',
          '--full-tree',
          commit,
          '--',
          ...(folder === '' ? [] : [folder]),
        ],
        quick,
        LIST_BUFFER,
      );
      if (listed.overflow) return yield* failed(planet, 'The planet has too many files to list.');
      if (listed.code !== 0) {
        return yield* failed(planet, `git ls-tree failed: ${lastLine(listed.stderr)}`);
      }
      return parseTree(listed.stdout)
        .filter((entry) => entry.type === 'blob' && isRegular(entry.mode))
        .map((entry): CodeFile => ({ path: entry.path }))
        .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    }).pipe(Effect.withSpan('Planets.listCodeFiles'));

  // `grep -z -n` on a commit: one `<commit>:<path>\0<line>\0<text>\n` record per match. A path
  // may hold a newline, so a record starts at each `\n<commit>:`; no path can hold the hash of
  // the commit it is in.
  const parseMatches = (output: string, commit: string): ReadonlyArray<CodeMatch> =>
    `\n${output}`
      .split(`\n${commit}:`)
      .slice(1)
      .flatMap((record) => {
        const [path = '', line = '', ...text] = record.replace(/\n$/u, '').split('\u0000');
        const number = Number(line);
        if (path === '' || !Number.isInteger(number) || number < 1) return [];
        return [{ path, line: number, text: text.join('\u0000') }];
      });

  const searchCode = (
    planet: Repository,
    commit: string,
    query: { readonly pattern: string; readonly folder: string; readonly ignoreCase: boolean },
  ) =>
    Effect.gen(function* () {
      yield* checkCommit(planet, commit);
      const searched = yield* gitRaw(
        planet.path,
        [
          '--literal-pathspecs',
          'grep',
          '-z',
          '-n',
          '-I',
          '-E',
          '--no-color',
          ...(query.ignoreCase ? ['-i'] : []),
          '-e',
          query.pattern,
          commit,
          '--',
          ...(query.folder === '' ? [] : [query.folder]),
        ],
        searchTimeoutMs,
        SEARCH_BUFFER,
      );
      if (searched.timedOut) {
        return yield* failed(planet, `The search ran out of time after ${searchTimeoutMs} ms.`);
      }
      if (!searched.overflow && searched.code === 1) return { matches: [], cut: false };
      if (!searched.overflow && searched.code !== 0) {
        return yield* failed(planet, `git grep failed: ${lastLine(searched.stderr)}`);
      }
      const output = searched.stdout.toString('utf-8');
      // After an overflow the last line may be half written.
      const whole = searched.overflow ? output.slice(0, output.lastIndexOf('\n')) : output;
      const matches = parseMatches(whole, commit);
      return {
        matches: matches.slice(0, MAX_RAW_MATCHES),
        cut: searched.overflow || matches.length > MAX_RAW_MATCHES,
      };
    }).pipe(Effect.withSpan('Planets.searchCode'));

  const readCodeFile = (planet: Repository, commit: string, path: string, maxBytes: number) =>
    Effect.gen(function* () {
      yield* checkCommit(planet, commit);
      const listed = yield* gitRaw(
        planet.path,
        ['--literal-pathspecs', 'ls-tree', '-z', '--long', '--full-tree', commit, '--', path],
        quick,
        LIST_BUFFER,
      );
      if (listed.code !== 0) {
        return yield* failed(planet, `git ls-tree failed: ${lastLine(listed.stderr)}`);
      }
      const entry = parseTree(listed.stdout).find((found) => found.path === path);
      if (entry === undefined || entry.type !== 'blob') return { _tag: 'missing' } as const;
      if (entry.mode === '120000') return { _tag: 'symlink' } as const;
      if (!isRegular(entry.mode)) return { _tag: 'missing' } as const;
      const size = Number(entry.size);
      if (size > maxBytes) return { _tag: 'tooLarge', size } as const;
      const read = yield* gitRaw(
        planet.path,
        ['cat-file', 'blob', entry.object],
        quick,
        maxBytes + 1,
      );
      if (read.code !== 0 || read.overflow) {
        return yield* failed(planet, `git cat-file failed: ${lastLine(read.stderr)}`);
      }
      return { _tag: 'content', bytes: new Uint8Array(read.stdout) } as const;
    }).pipe(Effect.withSpan('Planets.readCodeFile'));

  return Layer.succeed(
    RepositoriesOutbound,
    RepositoriesOutbound.of({
      list,
      named,
      isValidBranchName,
      defaultBase,
      branchExists,
      originUrl,
      worktrees,
      hasChanges,
      addWorktree,
      removeWorktree,
      codeRevision,
      listCodeFiles,
      searchCode,
      readCodeFile,
      fetchTags,
      tags,
      tagsContaining,
      commitOf,
      commits,
    }),
  );
};
