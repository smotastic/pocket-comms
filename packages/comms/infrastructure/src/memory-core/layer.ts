import {
  GitHostOutbound,
  GitHostRefusedError,
  MemoryCoreError,
  MemoryCoreMoveRefusedError,
  MemoryCoreNotConfiguredError,
  MemoryCoreOutbound,
  MemoryCorePushError,
  type LocalMemoryCore,
  type MemoryCoreChange,
  type MemoryCoreRemote,
} from '@pocket-comms/comms-application';
import {
  commitAuthor,
  gitUsername,
  isEntryId,
  isSameRepository,
  LOCAL_AUTHOR,
  MEMORY_CORE_README,
  NOTES_FOLDER,
  parseEntry,
  renderNote,
  renderTodo,
  TODOS_FOLDER,
  type CommitAuthor,
  type Entry,
  type EntryKind,
  type GitHostUser,
  type MemoryCoreStatus,
} from '@pocket-comms/comms-domain';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import * as Semaphore from 'effect/Semaphore';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { gitEnvironment } from '../repositories/git.js';
import { HISTORY_FORMAT, parseHistory } from './history.js';

// The memory core (spec 051, ADR 0026): a clone of the instance's memory core in the state folder,
// in which only this server writes. Since spec 056 the repository lives on any git host the owner
// sets in the app: the token's user is the clone's identity, and the token reaches git only for
// the one command that talks to the repository, in its environment (`http.extraHeader`), never in a
// file git could change or erase. Every write pulls with a rebase first, commits once and pushes; a
// refused push keeps the commit, and the next write pushes it. git runs with argument arrays, never
// a shell, and no error or log line carries the token. A local memory core (spec 066) is the same
// clone with no remote: it commits as Pocket Comms and never fetches or pushes.

export interface MemoryCoreOptions {
  /** The server's state folder; the clone is its `memory-core` folder. */
  readonly stateDir: string;
}

const BRANCH = 'main';
/** The git config key that names the repository a clone is of. */
const MARKER = 'pocket-comms.repository';
/** How long a pull counts as fresh for a read. */
const FRESH_MS = 30_000;
const GIT_TIMEOUT_MS = 30_000;

interface GitResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** The user name and the token git sends to the repository, for one command. */
interface GitAuth {
  readonly username: string;
  readonly token: Redacted.Redacted<string>;
}

const basicOf = (auth: GitAuth) =>
  Buffer.from(`${auth.username}:${Redacted.value(auth.token)}`).toString('base64');

/** git's environment, with the token as a header for this one command when it talks to a remote. */
const environmentOf = (auth: GitAuth | undefined) => {
  const env = gitEnvironment(process.env);
  // Configuration from the server's own environment never reaches the memory core's git.
  for (const name of Object.keys(env)) if (name.startsWith('GIT_CONFIG_')) delete env[name];
  if (auth === undefined) return env;
  return {
    ...env,
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'http.extraHeader',
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${basicOf(auth)}`,
    // A redirect would carry the header to another address.
    GIT_CONFIG_KEY_1: 'http.followRedirects',
    GIT_CONFIG_VALUE_1: 'false',
  };
};

/** `text` without the token, in either form git could show it. */
export const redact = (text: string, auth: GitAuth | undefined) => {
  if (auth === undefined) return text;
  const token = Redacted.value(auth.token);
  return [token, basicOf(auth)]
    .filter((secret) => secret !== '')
    .reduce((kept, secret) => kept.split(secret).join('***'), text);
};

const git = (cwd: string, args: ReadonlyArray<string>, auth?: GitAuth) =>
  Effect.callback<GitResult>((resume) => {
    const child = execFile(
      'git',
      [...args],
      { cwd, timeout: GIT_TIMEOUT_MS, env: environmentOf(auth) },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
        const reason = stderr || (error?.message ?? '');
        resume(Effect.succeed({ code, stdout, stderr: redact(reason, auth) }));
      },
    );
    return Effect.sync(() => void child.kill());
  });

const lastLine = (text: string) => text.trim().split('\n').at(-1)?.trim() ?? '';

/** Runs git and fails with `MemoryCoreError` when it does not succeed. */
const run = (cwd: string, args: ReadonlyArray<string>, auth?: GitAuth) =>
  Effect.flatMap(git(cwd, args, auth), (result) =>
    result.code === 0
      ? Effect.succeed(result.stdout)
      : Effect.fail(
          new MemoryCoreError({
            reason: `git ${args[0] ?? ''} failed in the memory core: ${lastLine(result.stderr)}`,
          }),
        ),
  );

const fileError = (what: string) => (cause: unknown) =>
  new MemoryCoreError({
    reason: `The memory core's ${what} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
  });

const readEntries = (clone: string) =>
  Effect.tryPromise({
    try: async () => {
      const entries: Array<Entry> = [];
      const fileIds = new Set<string>();
      const noteFileIds = new Set<string>();
      for (const folder of [TODOS_FOLDER, NOTES_FOLDER]) {
        const path = join(clone, folder);
        if (!existsSync(path)) continue;
        for (const name of (await readdir(path)).sort()) {
          if (!name.endsWith('.md')) continue;
          const fileId = name.slice(0, -'.md'.length);
          (folder === TODOS_FOLDER ? fileIds : noteFileIds).add(fileId);
          // An entry counts only in the file its id names.
          const entry = parseEntry(await readFile(join(path, name), 'utf-8'), fileId);
          if (entry !== undefined) entries.push(entry);
        }
      }
      return { entries, fileIds, noteFileIds };
    },
    catch: fileError('read'),
  });

/** The file of an entry, only ever inside the clone's folder of its kind. */
const entryPath = (clone: string, kind: EntryKind, id: string): string | undefined => {
  const folder = resolve(clone, kind === 'todo' ? TODOS_FOLDER : NOTES_FOLDER);
  const path = resolve(folder, `${id}.md`);
  return isEntryId(id) && path.startsWith(`${folder}${sep}`) ? path : undefined;
};

const writeFiles = (clone: string, change: MemoryCoreChange) =>
  Effect.gen(function* () {
    const written: Array<readonly [string, string]> = [];
    const removed: Array<string> = [];
    for (const entry of change.entries) {
      const path = entryPath(clone, entry.kind, entry.id);
      if (path === undefined) {
        return yield* new MemoryCoreError({ reason: `${entry.id} is not an entry id.` });
      }
      written.push([path, entry.kind === 'todo' ? renderTodo(entry) : renderNote(entry)]);
    }
    for (const gone of change.removed ?? []) {
      const path = entryPath(clone, gone.kind, gone.id);
      if (path === undefined) {
        return yield* new MemoryCoreError({ reason: `${gone.id} is not an entry id.` });
      }
      removed.push(path);
    }
    yield* writeAll(clone, written, removed);
  });

const writeAll = (
  clone: string,
  written: ReadonlyArray<readonly [string, string]>,
  removed: ReadonlyArray<string>,
) =>
  Effect.tryPromise({
    try: async () => {
      await mkdir(join(clone, TODOS_FOLDER), { recursive: true });
      await mkdir(join(clone, NOTES_FOLDER), { recursive: true });
      const keep = join(clone, NOTES_FOLDER, '.gitkeep');
      if (!existsSync(keep)) await writeFile(keep, '');
      const readme = join(clone, 'README.md');
      if (!existsSync(readme)) await writeFile(readme, MEMORY_CORE_README, 'utf-8');
      for (const [path, file] of written) await writeFile(path, file, 'utf-8');
      for (const path of removed) await rm(path, { force: true });
    },
    catch: fileError('write'),
  });

/**
 * The repository in use, and what its token's user gives once it is known; with no `remote`, the
 * local memory core.
 */
interface Current {
  readonly remote?: MemoryCoreRemote | undefined;
  user?: GitHostUser | undefined;
  author?: CommitAuthor | undefined;
}

const authOf = (current: Current): GitAuth | undefined =>
  current.user === undefined || current.remote === undefined
    ? undefined
    : {
        username: gitUsername(current.remote.host, current.user.login),
        token: current.remote.token,
      };

const remove = (path: string) =>
  Effect.tryPromise({
    try: () => rm(path, { recursive: true, force: true }),
    catch: fileError('clean-up'),
  });

const isoNow = Effect.map(Clock.currentTimeMillis, (now) => new Date(now).toISOString());

export const layer = (options: MemoryCoreOptions) =>
  Layer.effect(
    MemoryCoreOutbound,
    Effect.gen(function* () {
      const gitHostOutbound = yield* GitHostOutbound;
      const clone = join(options.stateDir, 'memory-core');
      const next = join(options.stateDir, 'memory-core.next');
      const old = join(options.stateDir, 'memory-core.old');
      const lock = yield* Semaphore.make(1);
      let current: Current | undefined;
      let prepared = false;
      let pulledAt = Number.NEGATIVE_INFINITY;
      // The last time a read tried to reach the repository, so reads do not wait on a host that is
      // down more than once per FRESH_MS.
      let attemptedAt = Number.NEGATIVE_INFINITY;
      let status: MemoryCoreStatus = { state: 'none' };

      const setStatus = (found: 'connected' | 'failing', reason: string) =>
        Effect.map(isoNow, (at) => {
          status =
            found === 'connected'
              ? { state: 'connected', user: reason, at }
              : { state: 'failing', reason, at };
        });

      const fail = (reason: string) =>
        Effect.andThen(setStatus('failing', reason), Effect.fail(new MemoryCoreError({ reason })));

      /** The token's user, read once per remote from its git host. */
      const identify = (target: Current, remote: MemoryCoreRemote) =>
        Effect.gen(function* () {
          if (target.user !== undefined) return target.user;
          const user = yield* gitHostOutbound
            .identify(remote.host, remote.address, remote.token)
            .pipe(Effect.catchTag('GitHostRefusedError', (error) => fail(error.reason)));
          target.user = user;
          target.author = commitAuthor(remote.host, remote.address.serverHost, user);
          return user;
        });

      /**
       * Sets the clone's origin and identity, and drops what missions' preparation left in it. The
       * local memory core has no origin and no mark.
       */
      const configure = (path: string, target: Current) =>
        Effect.gen(function* () {
          const author = target.author;
          if (author === undefined) return;
          const url = target.remote?.address.cloneUrl;
          if (url === undefined) {
            yield* git(path, ['remote', 'remove', 'origin']);
            yield* git(path, ['config', '--unset-all', MARKER]);
          } else {
            // A start that stopped after `init` has no remote yet.
            const added = yield* git(path, ['remote', 'add', 'origin', url]);
            if (added.code !== 0) yield* run(path, ['remote', 'set-url', 'origin', url]);
          }
          // Before spec 056 the mission bot prepared the clone as a worktree: its worktree config
          // would win over the identity below, and its credential file is no longer used.
          yield* git(path, ['config', '--unset-all', 'extensions.worktreeConfig']);
          yield* Effect.tryPromise({
            try: () => rm(join(path, '.git', 'config.worktree'), { force: true }),
            catch: fileError('clean-up'),
          });
          yield* git(path, ['config', '--unset-all', 'credential.helper']);
          yield* git(path, ['config', '--unset-all', 'remote.origin.pushurl']);
          yield* run(path, ['config', 'user.name', author.name]);
          yield* run(path, ['config', 'user.email', author.email]);
          yield* run(path, ['config', 'commit.gpgsign', 'false']);
          if (url !== undefined) yield* run(path, ['config', MARKER, url]);
        });

      const initClone = (path: string) =>
        Effect.gen(function* () {
          if (existsSync(join(path, '.git'))) return;
          yield* Effect.tryPromise({
            try: () => mkdir(path, { recursive: true }),
            catch: fileError('folder'),
          });
          yield* run(path, ['init', '-q', '-b', BRANCH]);
        });

      /** Puts back a clone a stopped move left in `memory-core.old`. */
      const recover = Effect.gen(function* () {
        if (existsSync(clone) || !existsSync(old)) return;
        yield* Effect.tryPromise({ try: () => rename(old, clone), catch: fileError('move') });
      });

      /**
       * Drops a clone of another repository than `target`'s, which a move that stopped between
       * its folders and its setting can leave. A clone from before spec 056 has no mark and stays.
       */
      const dropForeign = (target: Current) =>
        Effect.gen(function* () {
          if (target.remote === undefined || !existsSync(join(clone, '.git'))) return;
          const marked = yield* git(clone, ['config', '--get', MARKER]);
          const url = marked.stdout.trim();
          if (marked.code !== 0 || url === '') return;
          if (isSameRepository(url, target.remote.address.cloneUrl)) return;
          yield* Effect.logWarning(
            'The memory core clone was of another repository; it is cloned again',
          );
          yield* remove(clone);
        });

      /** The clone, made once, with the identity of the token's user set once per remote. */
      const ensure = Effect.gen(function* () {
        const target = current;
        if (target === undefined) return yield* new MemoryCoreNotConfiguredError();
        if (prepared) return target;
        const { remote } = target;
        if (remote === undefined) target.author = LOCAL_AUTHOR;
        else yield* identify(target, remote);
        yield* recover;
        yield* dropForeign(target);
        yield* initClone(clone);
        yield* configure(clone, target);
        prepared = true;
        return target;
      });

      /**
       * Brings the clone up to date: fetches `main` and rebases the clone's own commits on it.
       * An empty memory core has nothing to fetch. A rebase that does not apply is undone. The
       * local memory core has nothing to pull.
       */
      const pull = (target: Current) =>
        Effect.gen(function* () {
          if (target.remote === undefined) return;
          const auth = authOf(target);
          const fetched = yield* git(clone, ['fetch', '-q', 'origin', BRANCH], auth);
          if (fetched.code !== 0) {
            const listed = yield* git(clone, ['ls-remote', '--heads', 'origin', BRANCH], auth);
            if (listed.code !== 0) {
              return yield* fail(
                `git fetch failed in the memory core: ${lastLine(fetched.stderr)}`,
              );
            }
            if (listed.stdout.trim() !== '') {
              return yield* fail(
                `git fetch failed in the memory core: ${lastLine(fetched.stderr)}`,
              );
            }
          } else {
            const head = yield* git(clone, ['rev-parse', '-q', '--verify', 'HEAD']);
            if (head.code !== 0) {
              yield* run(clone, ['checkout', '-q', '-B', BRANCH, `origin/${BRANCH}`]);
            } else {
              const rebased = yield* git(clone, ['rebase', '-q', `origin/${BRANCH}`]);
              if (rebased.code !== 0) {
                // The clone's unpushed commits conflict with the memory core: the memory core
                // wins, and the change at hand is written again on top of it.
                yield* git(clone, ['rebase', '--abort']);
                yield* run(clone, ['reset', '-q', '--hard', `origin/${BRANCH}`]);
                yield* Effect.logWarning(
                  'The memory core dropped unpushed commits that conflicted',
                ).pipe(Effect.annotateLogs({ reason: lastLine(rebased.stderr) }));
              }
            }
          }
          pulledAt = yield* Clock.currentTimeMillis;
          yield* setStatus('connected', target.user?.login ?? '');
        });

      /** Prepares the clone and pulls when asked or when the last pull is no longer fresh. */
      const refresh = (fresh: boolean) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          if (!fresh && now - attemptedAt <= FRESH_MS && existsSync(join(clone, '.git'))) return;
          attemptedAt = now;
          const target = yield* ensure.pipe(
            // A read shows the clone's state when the git host cannot be reached.
            Effect.catchTag('MemoryCoreError', (error) =>
              existsSync(join(clone, '.git'))
                ? Effect.as(
                    Effect.logWarning('The memory core was not prepared').pipe(
                      Effect.annotateLogs({ reason: error.reason }),
                    ),
                    undefined,
                  )
                : Effect.fail(error),
            ),
          );
          if (target === undefined) return;
          if (fresh || now - pulledAt > FRESH_MS) {
            yield* pull(target).pipe(
              Effect.catch((error) =>
                Effect.logWarning('The memory core was not pulled').pipe(
                  Effect.annotateLogs({ reason: error.reason }),
                ),
              ),
            );
          }
        });

      const entries = (read?: { readonly fresh?: boolean }) =>
        lock.withPermits(1)(Effect.andThen(refresh(read?.fresh === true), readEntries(clone)));

      const history = (limit: number) =>
        lock.withPermits(1)(
          Effect.gen(function* () {
            yield* refresh(false);
            const head = yield* git(clone, ['rev-parse', '-q', '--verify', 'HEAD']);
            if (head.code !== 0) return [];
            const output = yield* run(clone, [
              'log',
              '-n',
              String(limit),
              '--no-renames',
              `--format=${HISTORY_FORMAT}`,
              '--name-status',
              '--',
              TODOS_FOLDER,
              NOTES_FOLDER,
            ]);
            return parseHistory(output);
          }),
        );

      /** Drops what a failed write left in the clone, so it never blocks the next pull. */
      const discard = Effect.gen(function* () {
        const head = yield* git(clone, ['rev-parse', '-q', '--verify', 'HEAD']);
        if (head.code === 0) yield* git(clone, ['reset', '-q', '--hard', 'HEAD']);
        yield* git(clone, ['clean', '-fdq', '--', TODOS_FOLDER, NOTES_FOLDER, 'README.md']);
      });

      const write = (change: MemoryCoreChange, message: string) =>
        lock.withPermits(1)(
          Effect.gen(function* () {
            const target = yield* ensure;
            yield* discard;
            yield* pull(target);
            yield* writeFiles(clone, change);
            yield* run(clone, ['add', '-A', '--', TODOS_FOLDER, NOTES_FOLDER, 'README.md']);
            const staged = yield* git(clone, ['diff', '--cached', '--quiet']);
            if (target.remote === undefined) {
              // The local memory core commits and never pushes (spec 066, requirement 2).
              if (staged.code !== 0) yield* run(clone, ['commit', '-q', '-m', message]);
              return;
            }
            if (staged.code === 0) {
              const ahead = yield* git(clone, ['rev-list', '--count', `origin/${BRANCH}..HEAD`]);
              if (ahead.code === 0 && ahead.stdout.trim() === '0') return;
            } else {
              yield* run(clone, ['commit', '-q', '-m', message]);
            }
            const pushed = yield* git(
              clone,
              ['push', '-q', 'origin', `HEAD:${BRANCH}`],
              authOf(target),
            );
            if (pushed.code !== 0) {
              const reason = `The memory core was committed but not pushed: ${lastLine(pushed.stderr)}`;
              yield* setStatus('failing', reason);
              return yield* new MemoryCorePushError({ reason });
            }
            yield* setStatus('connected', target.user?.login ?? '');
          }).pipe(
            Effect.tapError((error) =>
              error._tag === 'MemoryCoreError' && prepared ? discard : Effect.void,
            ),
          ),
        );

      /** Whether the clone has commits its repository does not have yet (spec 056, req. 14). */
      const unpushed = Effect.gen(function* () {
        if (!existsSync(join(clone, '.git'))) return false;
        const head = yield* git(clone, ['rev-parse', '-q', '--verify', 'HEAD']);
        if (head.code !== 0) return false;
        const tracked = yield* git(clone, ['rev-parse', '-q', '--verify', `origin/${BRANCH}`]);
        if (tracked.code !== 0) return true;
        const ahead = yield* run(clone, ['rev-list', '--count', `origin/${BRANCH}..HEAD`]);
        return ahead.trim() !== '0';
      });

      /** Makes the local memory core the one in use; the next request prepares its clone. */
      const switchToLocal = Effect.gen(function* () {
        current = { author: LOCAL_AUTHOR };
        prepared = false;
        pulledAt = Number.NEGATIVE_INFINITY;
        attemptedAt = Number.NEGATIVE_INFINITY;
        status = { state: 'local', at: yield* isoNow };
      });

      const use = (target: MemoryCoreRemote | LocalMemoryCore | undefined) =>
        lock.withPermits(1)(
          target === 'local'
            ? switchToLocal
            : Effect.sync(() => {
                current = target === undefined ? undefined : { remote: target };
                prepared = false;
                pulledAt = Number.NEGATIVE_INFINITY;
                attemptedAt = Number.NEGATIVE_INFINITY;
                status = target === undefined ? { state: 'none' } : { state: 'unchecked' };
              }),
        );

      const connectLocal = <E>(persist: Effect.Effect<void, E>) =>
        lock.withPermits(1)(
          Effect.gen(function* () {
            const wasLocal = current !== undefined && current.remote === undefined;
            yield* persist;
            // Saved as local again: nothing changes (spec 066, requirement 13).
            if (!wasLocal) yield* Effect.uninterruptible(switchToLocal);
          }),
        );

      /** Whether the clone holds a to-do or a note, so a repository with commits may replace it. */
      const hasEntries = Effect.gen(function* () {
        if (!existsSync(join(clone, '.git'))) return false;
        const read = yield* readEntries(clone);
        return read.fileIds.size > 0 || read.noteFileIds.size > 0;
      });

      const connect = <E>(remote: MemoryCoreRemote, persist: Effect.Effect<void, E>) =>
        lock.withPermits(1)(
          Effect.gen(function* () {
            const target: Current = { remote };
            const user = yield* gitHostOutbound.identify(remote.host, remote.address, remote.token);
            const author = commitAuthor(remote.host, remote.address.serverHost, user);
            target.user = user;
            target.author = author;
            const auth = authOf(target);
            const url = remote.address.cloneUrl;
            yield* Effect.tryPromise({
              try: () => mkdir(options.stateDir, { recursive: true }),
              catch: fileError('folder'),
            });
            yield* recover;
            const listed = yield* git(options.stateDir, ['ls-remote', '--heads', url], auth);
            if (listed.code !== 0) {
              return yield* new GitHostRefusedError({
                reason: `git cannot reach ${url}: ${lastLine(listed.stderr)}`,
              });
            }
            const heads = listed.stdout
              .split('\n')
              .map((line) => line.split('\t')[1]?.trim() ?? '')
              .filter((ref) => ref !== '');
            if (heads.length > 0 && !heads.includes(`refs/heads/${BRANCH}`)) {
              return yield* new GitHostRefusedError({
                reason: `The repository ${remote.address.path} has branches but no ${BRANCH}. The memory core keeps its entries on ${BRANCH}.`,
              });
            }
            const fromLocal = current !== undefined && current.remote === undefined;
            const same =
              current?.remote !== undefined &&
              isSameRepository(current.remote.address.cloneUrl, url) &&
              existsSync(join(clone, '.git'));
            if (fromLocal && heads.length > 0 && (yield* hasEntries)) {
              // A local core's entries never merge into another history (spec 066, req. 10).
              return yield* new MemoryCoreMoveRefusedError({
                reason: `The repository ${remote.address.path} already has entries, and the local memory core has its own. Choose an empty repository to keep the local entries.`,
              });
            }
            if (!same) {
              // The local memory core never pushes, so its commits do not count as unpushed.
              if (!fromLocal && (yield* unpushed)) {
                return yield* new MemoryCoreMoveRefusedError({
                  reason:
                    'The memory core has commits that are not pushed yet. Try again when it can be pushed, or keep the current repository.',
                });
              }
              yield* remove(next);
              const head = existsSync(join(clone, '.git'))
                ? yield* git(clone, ['rev-parse', '-q', '--verify', 'HEAD'])
                : undefined;
              if (heads.length === 0 && head?.code === 0) {
                // An empty repository gets the current history (requirement 15). This happens
                // before the setting is kept: a save that fails later leaves the history there,
                // which a next save to the same repository then simply uses.
                yield* run(clone, ['push', '-q', url, `HEAD:refs/heads/${BRANCH}`], auth);
              }
              yield* initClone(next);
              yield* configure(next, target);
              if (heads.length > 0 || head?.code === 0) {
                yield* run(next, ['fetch', '-q', 'origin', BRANCH], auth);
                yield* run(next, ['checkout', '-q', '-B', BRANCH, `origin/${BRANCH}`]);
              }
            }
            // From here the folders, the setting and the state change together, so a dropped
            // request cannot stop them halfway.
            return yield* Effect.uninterruptible(
              Effect.gen(function* () {
                if (same) yield* persist;
                else yield* swap(persist);
                current = target;
                prepared = false;
                pulledAt = Number.NEGATIVE_INFINITY;
                attemptedAt = Number.NEGATIVE_INFINITY;
                yield* setStatus('connected', user.login);
                return { user, author };
              }),
            );
          }).pipe(Effect.ensuring(Effect.ignore(remove(next)))),
        );

      /**
       * Puts the staged clone in place, keeps the setting, then drops the old clone. A setting that
       * cannot be kept puts the old clone back.
       */
      const swap = <E>(persist: Effect.Effect<void, E>) =>
        Effect.gen(function* () {
          yield* remove(old);
          const hadClone = existsSync(clone);
          const move = (from: string, to: string) =>
            Effect.tryPromise({ try: () => rename(from, to), catch: fileError('move') });
          if (hadClone) yield* move(clone, old);
          yield* move(next, clone).pipe(
            Effect.tapError(() => (hadClone ? Effect.ignore(move(old, clone)) : Effect.void)),
          );
          yield* persist.pipe(
            Effect.tapError(() =>
              Effect.ignore(
                Effect.andThen(remove(clone), hadClone ? move(old, clone) : Effect.void),
              ),
            ),
          );
          yield* Effect.ignore(remove(old));
        });

      return MemoryCoreOutbound.of({
        get configured() {
          return current !== undefined;
        },
        connection: Effect.sync(() => ({ status, author: current?.author })),
        use,
        connect,
        connectLocal,
        entries,
        history,
        write,
      });
    }),
  );
