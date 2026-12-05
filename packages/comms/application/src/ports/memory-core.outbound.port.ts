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
    }) => Effect.Effect<ReadonlyArray<Entry>, MemoryCoreError | MemoryCoreNotConfiguredError>;
    /**
     * Writes the to-dos, with the README and folders when missing, as one commit with `message`,
     * and pushes it. Nothing changed makes no commit.
     */
    readonly write: (
      todos: ReadonlyArray<Todo>,
      message: string,
    ) => Effect.Effect<
      void,
      MemoryCoreError | MemoryCoreNotConfiguredError | MemoryCorePushError
    >;
  }
>()('comms/application/MemoryCoreOutbound') {}
