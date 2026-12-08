import type {
  CommitAuthor,
  Entry,
  EntryKind,
  GitHost,
  GitHostUser,
  MemoryCoreStatus,
  RepositoryAddress,
} from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import type * as Redacted from 'effect/Redacted';
import type {
  GitHostRefusedError,
  MemoryCoreError,
  MemoryCoreMoveRefusedError,
  MemoryCoreNotConfiguredError,
  MemoryCorePushError,
} from '../errors.js';

// The outbound port of the memory core (spec 051, ADR 0026): the instance's git repository of
// Markdown entries. Pocket Comms is its only writer. Since spec 056 the repository can live on any
// git host; it commits and pushes as the user of the token it is given.

/** The repository the memory core uses, and the token that reaches it. */
export interface MemoryCoreRemote {
  readonly host: GitHost;
  readonly address: RepositoryAddress;
  readonly token: Redacted.Redacted<string>;
}

/** The memory core with no remote (spec 066): it commits in the state folder and never pushes. */
export type LocalMemoryCore = 'local';

/** The memory core's status, and the author of its commits once known. */
export interface MemoryCoreConnection {
  readonly status: MemoryCoreStatus;
  readonly author?: CommitAuthor | undefined;
}

/** What a successful connect found: the token's user and the commits' author. */
export interface MemoryCoreConnected {
  readonly user: GitHostUser;
  readonly author: CommitAuthor;
}

/** What a read finds: the entries it can read, and the ids of every file, readable or not. */
export interface MemoryCoreRead {
  readonly entries: ReadonlyArray<Entry>;
  /** The ids of every file in `todos/`. */
  readonly fileIds: ReadonlySet<string>;
  /** The ids of every file in `notes/` (spec 055). */
  readonly noteFileIds: ReadonlySet<string>;
}

/** An entry by its kind and id. */
export interface EntryRef {
  readonly kind: EntryKind;
  readonly id: string;
}

/** What one commit changes: the entries it writes and the entries whose files it removes. */
export interface MemoryCoreChange {
  readonly entries: ReadonlyArray<Entry>;
  readonly removed?: ReadonlyArray<EntryRef>;
}

/** How a commit changed a file of the memory core. */
export type FileChange = 'added' | 'changed' | 'removed';

/** One commit of the memory core's history (spec 052): when it was made and the files it changed. */
export interface MemoryCoreCommit {
  readonly sha: string;
  /** When the commit was made, as an ISO time. */
  readonly at: string;
  readonly files: ReadonlyArray<{ readonly path: string; readonly change: FileChange }>;
}

export class MemoryCoreOutbound extends Context.Service<
  MemoryCoreOutbound,
  {
    /** Whether the instance has a memory core now; it changes with `use` and `connect`. */
    readonly configured: boolean;
    /** The status of spec 056 (requirement 18) and the commits' author. */
    readonly connection: Effect.Effect<MemoryCoreConnection>;
    /**
     * Makes `target` the memory core from the next request on, without reaching it (the start):
     * a remote (status `unchecked`), the local memory core (status `local`), or `undefined`, which
     * leaves the instance without one (status `none`).
     */
    readonly use: (target: MemoryCoreRemote | LocalMemoryCore | undefined) => Effect.Effect<void>;
    /**
     * The owner's save (spec 056, requirements 12 to 17): reads the token's user, reaches the
     * repository with git, and for another repository refuses while commits are unpushed, then
     * stages the new clone (an empty repository first gets the current history). Only then it
     * runs `persist` and switches to `remote`. Any failure keeps the old remote and its clone.
     * From the local memory core (spec 066, requirements 8 to 10) nothing counts as unpushed, and
     * a repository with commits is taken only while the local core has no entry.
     */
    readonly connect: <E>(
      remote: MemoryCoreRemote,
      persist: Effect.Effect<void, E>,
    ) => Effect.Effect<
      MemoryCoreConnected,
      GitHostRefusedError | MemoryCoreError | MemoryCoreMoveRefusedError | E
    >;
    /**
     * The owner's save of the local memory core (spec 066, requirements 12 and 13): runs
     * `persist`, then stops fetching and pushing; the clone, its history and any unpushed commit
     * stay, and the next commit is by the local author. A failed `persist` changes nothing.
     */
    readonly connectLocal: <E>(persist: Effect.Effect<void, E>) => Effect.Effect<void, E>;
    /**
     * Every entry Pocket Comms can read. `fresh` pulls first; otherwise a pull older than a short
     * while is repeated. When the pull fails, the clone's entries are read.
     */
    readonly entries: (options?: {
      readonly fresh?: boolean;
    }) => Effect.Effect<MemoryCoreRead, MemoryCoreError | MemoryCoreNotConfiguredError>;
    /**
     * The latest `limit` commits that change an entry, newest first, read as `entries` reads: a
     * pull older than a short while is repeated. An empty memory core has none.
     */
    readonly history: (
      limit: number,
    ) => Effect.Effect<
      ReadonlyArray<MemoryCoreCommit>,
      MemoryCoreError | MemoryCoreNotConfiguredError
    >;
    /**
     * Writes the change's entries and removes its removed files, with the README and folders when
     * missing, as one commit with `message`, and pushes it, with any commit an earlier push left.
     * Nothing changed makes no commit. An id that is not a safe file name fails the write.
     */
    readonly write: (
      change: MemoryCoreChange,
      message: string,
    ) => Effect.Effect<void, MemoryCoreError | MemoryCoreNotConfiguredError | MemoryCorePushError>;
  }
>()('comms/application/MemoryCoreOutbound') {}
