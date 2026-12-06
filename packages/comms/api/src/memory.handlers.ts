import { MemoryInbound } from '@pocket-comms/comms-application';
import { CommsApi } from '@pocket-comms/comms-contract';
import * as Effect from 'effect/Effect';
import { HttpApiBuilder } from 'effect/http-api';
import { problems } from './problems.js';

// The memory core screen (spec 052): to-dos per alert, notes and recent changes. Reads only.

const readProblems = {
  MemoryCoreNotConfiguredError: problems.memoryCoreNotConfigured,
  MemoryCoreError: problems.memoryCoreUnavailable,
} as const;

export const memoryHandlers = HttpApiBuilder.group(
  CommsApi,
  'memory',
  Effect.fn(function* (handlers) {
    const memory = yield* MemoryInbound;

    return handlers
      .handle('todos', () => memory.todos.pipe(Effect.catchTags(readProblems)))
      .handle('notes', () => memory.notes.pipe(Effect.catchTags(readProblems)))
      .handle('note', ({ params }) =>
        memory
          .note(params.id)
          .pipe(Effect.catchTags({ ...readProblems, NoteNotFoundError: problems.noteNotFound })),
      )
      .handle('changes', () => memory.changes.pipe(Effect.catchTags(readProblems)));
  }),
);
