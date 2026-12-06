import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type {
  MemoryChangesDto,
  MemoryTodoListDto,
  NoteDto,
  NoteListDto,
} from '../dto/memory.dto.js';
import type {
  MemoryCoreError,
  MemoryCoreNotConfiguredError,
  NoteNotFoundError,
} from '../errors.js';
import { makeMemory } from '../use-cases/memory.use-case.js';

type ReadError = MemoryCoreError | MemoryCoreNotConfiguredError;

// The inbound port of the memory core screen (spec 052): reads only.

export class MemoryInbound extends Context.Service<
  MemoryInbound,
  {
    /** Every to-do as one row per alert. */
    readonly todos: Effect.Effect<MemoryTodoListDto, ReadError>;
    readonly notes: Effect.Effect<NoteListDto, ReadError>;
    readonly note: (id: string) => Effect.Effect<NoteDto, ReadError | NoteNotFoundError>;
    /** The changes of the latest 50 commits that change an entry. */
    readonly changes: Effect.Effect<MemoryChangesDto, ReadError>;
  }
>()('comms/application/MemoryInbound') {
  static readonly layer = Layer.effect(MemoryInbound, makeMemory);
}
