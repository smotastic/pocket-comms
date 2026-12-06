import type { Entry, Todo } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import type {
  MemoryCoreError,
  MemoryCoreNotConfiguredError,
  MemoryCorePushError,
} from '../errors.js';

// The outbound port of the memory core (spec 051, ADR 0026): the instance's git repository of
// Markdown entries. Pocket Comms is its only writer; it commits and pushes as the mission bot.

/** What a read finds: the entries it can read, and the ids of every file, readable or not. */
export interface MemoryCoreRead {
  readonly entries: ReadonlyArray<Entry>;
  readonly fileIds: ReadonlySet<string>;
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
    /** Whether the instance names a memory core. */
    readonly configured: boolean;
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
     * Writes the to-dos, with the README and folders when missing, as one commit with `message`,
     * and pushes it, with any commit an earlier push left. Nothing changed makes no commit.
     * A to-do whose id is not a safe file name fails the write.
     */
    readonly write: (
      todos: ReadonlyArray<Todo>,
      message: string,
    ) => Effect.Effect<void, MemoryCoreError | MemoryCoreNotConfiguredError | MemoryCorePushError>;
  }
>()('comms/application/MemoryCoreOutbound') {}
