import {
  MemoryCoreError,
  MemoryCoreNotConfiguredError,
  MemoryCoreOutbound,
  MemoryCorePushError,
  MissionBotOutbound,
  type MemoryCoreChange,
} from '@pocket-comms/comms-application';
import {
  isEntryId,
  MEMORY_CORE_README,
  NOTES_FOLDER,
  parseEntry,
  parseRemote,
  renderNote,
  renderTodo,
  TODOS_FOLDER,
  type Entry,
  type EntryKind,
} from '@pocket-comms/comms-domain';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Semaphore from 'effect/Semaphore';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { gitEnvironment } from '../repositories/git.js';
import { HISTORY_FORMAT, parseHistory } from './history.js';

// The memory core (spec 051, ADR 0026): a clone of the instance's memory core in the state folder,
// in which only this server writes. The mission bot gives the clone its identity and its push
// credentials. Every write pulls with a rebase first, commits once and pushes; a refused push
// keeps the commit, and the next write pushes it. git runs with argument arrays, never a shell.

export interface MemoryCoreOptions {
  /** The setting `COMMS_MEMORY_CORE`: the memory core's git URL on the app's Gitea. */
  readonly url: string;
  /** The app's Gitea, such as `http://localhost:3000`; the clone fetches and pushes there. */
  readonly giteaUrl: string;
  /** The server's state folder; the clone is its `memory-core` folder. */
  readonly stateDir: string;
}

const BRANCH = 'main';
/** How long a pull counts as fresh for a read. */
const FRESH_MS = 30_000;
const GIT_TIMEOUT_MS = 30_000;

interface GitResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

const git = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.callback<GitResult>((resume) => {
    const child = execFile(
      'git',
      [...args],
      { cwd, timeout: GIT_TIMEOUT_MS, env: gitEnvironment(process.env) },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
        resume(Effect.succeed({ code, stdout, stderr: stderr || (error?.message ?? '') }));
      },
    );
    return Effect.sync(() => void child.kill());
  });

const lastLine = (text: string) => text.trim().split('\n').at(-1)?.trim() ?? '';

/** Runs git and fails with `MemoryCoreError` when it does not succeed. */
const run = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.flatMap(git(cwd, args), (result) =>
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

export const layer = (options: MemoryCoreOptions) =>
  Layer.effect(
    MemoryCoreOutbound,
    Effect.gen(function* () {
      const bot = yield* MissionBotOutbound;
      const clone = join(options.stateDir, 'memory-core');
      const lock = yield* Semaphore.make(1);
      const remote = parseRemote(options.url);
      const repository =
        remote === undefined ? undefined : { owner: remote.owner, name: remote.name };
      const origin =
        repository === undefined
          ? undefined
          : `${options.giteaUrl.replace(/\/+$/u, '')}/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}.git`;
      let prepared = false;
      let pulledAt = Number.NEGATIVE_INFINITY;

      /** The clone, made once, with the bot's identity and credentials set once per start. */
      const ensure = Effect.gen(function* () {
        if (repository === undefined || origin === undefined) {
          return yield* new MemoryCoreError({
            reason: `COMMS_MEMORY_CORE (${options.url}) names no repository on the app's Gitea.`,
          });
        }
        if (prepared) return;
        if (!existsSync(join(clone, '.git'))) {
          yield* Effect.tryPromise({
            try: () => mkdir(clone, { recursive: true }),
            catch: fileError('folder'),
          });
          yield* run(clone, ['init', '-q', '-b', BRANCH]);
        }
        // A start that stopped after `init` has no remote yet.
        const added = yield* git(clone, ['remote', 'add', 'origin', origin]);
        if (added.code !== 0) yield* run(clone, ['remote', 'set-url', 'origin', origin]);
        yield* bot
          .prepareWorktree(clone, repository)
          .pipe(Effect.mapError((error) => new MemoryCoreError({ reason: error.reason })));
        prepared = true;
      });

      /**
       * Brings the clone up to date: fetches `main` and rebases the clone's own commits on it.
       * An empty memory core has nothing to fetch. A rebase that does not apply is undone.
       */
      const pull = Effect.gen(function* () {
        const fetched = yield* git(clone, ['fetch', '-q', 'origin', BRANCH]);
        if (fetched.code !== 0) {
          const listed = yield* run(clone, ['ls-remote', '--heads', 'origin', BRANCH]);
          if (listed.trim() === '') return;
          return yield* new MemoryCoreError({
            reason: `git fetch failed in the memory core: ${lastLine(fetched.stderr)}`,
          });
        }
        const head = yield* git(clone, ['rev-parse', '-q', '--verify', 'HEAD']);
        if (head.code !== 0) {
          yield* run(clone, ['checkout', '-q', '-B', BRANCH, `origin/${BRANCH}`]);
        } else {
          const rebased = yield* git(clone, ['rebase', '-q', `origin/${BRANCH}`]);
          if (rebased.code !== 0) {
            // The clone's unpushed commits conflict with the memory core: the memory core wins,
            // and the change at hand is written again on top of it.
            yield* git(clone, ['rebase', '--abort']);
            yield* run(clone, ['reset', '-q', '--hard', `origin/${BRANCH}`]);
            yield* Effect.logWarning(
              'The memory core dropped unpushed commits that conflicted',
            ).pipe(Effect.annotateLogs({ reason: lastLine(rebased.stderr) }));
          }
        }
        pulledAt = yield* Clock.currentTimeMillis;
      });

      /** Prepares the clone and pulls when asked or when the last pull is no longer fresh. */
      const refresh = (fresh: boolean) =>
        Effect.gen(function* () {
          yield* ensure;
          const now = yield* Clock.currentTimeMillis;
          if (fresh || now - pulledAt > FRESH_MS) {
            // A read shows the clone's state when Gitea cannot be reached.
            yield* pull.pipe(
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
        yield* git(clone, ['clean', '-fdq', '--', TODOS_FOLDER, NOTES_FOLDER]);
      });

      const write = (change: MemoryCoreChange, message: string) =>
        lock.withPermits(1)(
          Effect.gen(function* () {
            yield* ensure;
            yield* discard;
            yield* pull;
            yield* writeFiles(clone, change);
            yield* run(clone, ['add', '-A', '--', TODOS_FOLDER, NOTES_FOLDER, 'README.md']);
            const staged = yield* git(clone, ['diff', '--cached', '--quiet']);
            if (staged.code === 0) {
              const ahead = yield* git(clone, ['rev-list', '--count', `origin/${BRANCH}..HEAD`]);
              if (ahead.code === 0 && ahead.stdout.trim() === '0') return;
            } else {
              yield* run(clone, ['commit', '-q', '-m', message]);
            }
            const pushed = yield* git(clone, ['push', '-q', 'origin', `HEAD:${BRANCH}`]);
            if (pushed.code !== 0) {
              return yield* new MemoryCorePushError({
                reason: `The memory core was committed but not pushed: ${lastLine(pushed.stderr)}`,
              });
            }
          }).pipe(
            Effect.tapError((error) =>
              error._tag === 'MemoryCoreError' && prepared ? discard : Effect.void,
            ),
          ),
        );

      return MemoryCoreOutbound.of({ configured: true, entries, history, write });
    }),
  );

/** An instance without a memory core. */
export const layerNone = Layer.succeed(
  MemoryCoreOutbound,
  MemoryCoreOutbound.of({
    configured: false,
    entries: () => Effect.fail(new MemoryCoreNotConfiguredError()),
    history: () => Effect.fail(new MemoryCoreNotConfiguredError()),
    write: () => Effect.fail(new MemoryCoreNotConfiguredError()),
  }),
);
