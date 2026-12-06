import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type {
  MemoryChangesDto,
  MemoryTodoListDto,
  NoteDto,
  NoteListDto,
} from '../dto/memory.dto.js';
import type { InvalidInputError, NoteFilter, NoteInput } from '@pocket-comms/comms-domain';
import type {
  MemoryCoreError,
  MemoryCoreNotConfiguredError,
  MemoryCorePushError,
  NoteExistsError,
  NoteNotFoundError,
} from '../errors.js';
import { makeMemory } from '../use-cases/memory.use-case.js';

type ReadError = MemoryCoreError | MemoryCoreNotConfiguredError;
type WriteError = ReadError | MemoryCorePushError;

// The inbound port of the memory core screen (spec 052) and of the notes agents and the brainstorm
// keep (spec 055).

export class MemoryInbound extends Context.Service<
  MemoryInbound,
  {
    /** Every to-do as one row per alert. */
    readonly todos: Effect.Effect<MemoryTodoListDto, ReadError>;
    /** The notes that pass every given filter, newest first. */
    readonly notes: (filter?: NoteFilter) => Effect.Effect<NoteListDto, ReadError>;
    readonly note: (id: string) => Effect.Effect<NoteDto, ReadError | NoteNotFoundError>;
    /** Writes a new note; a file with its id, readable or not, is a conflict. */
    readonly createNote: (
      id: string,
      input: NoteInput,
    ) => Effect.Effect<NoteDto, WriteError | InvalidInputError | NoteExistsError>;
    /** Replaces a note as a whole; its `created` stays. */
    readonly replaceNote: (
      id: string,
      input: NoteInput,
    ) => Effect.Effect<NoteDto, WriteError | InvalidInputError | NoteNotFoundError>;
    readonly deleteNote: (id: string) => Effect.Effect<void, WriteError | NoteNotFoundError>;
    /** The changes of the latest 50 commits that change an entry. */
    readonly changes: Effect.Effect<MemoryChangesDto, ReadError>;
  }
>()('comms/application/MemoryInbound') {
  static readonly layer = Layer.effect(MemoryInbound, makeMemory);
}
