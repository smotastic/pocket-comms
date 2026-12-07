import { MemoryCoreSettingsInbound, MemoryInbound } from '@pocket-comms/comms-application';
import { CommsApi } from '@pocket-comms/comms-contract';
import * as Effect from 'effect/Effect';
import { HttpApiBuilder } from 'effect/http-api';
import { problems } from './problems.js';

// The memory core screen (spec 052): to-dos per alert, notes and recent changes; the notes agents
// and the brainstorm keep (spec 055); and the memory core's setting (spec 056).

const readProblems = {
  MemoryCoreNotConfiguredError: problems.memoryCoreNotConfigured,
  MemoryCoreError: problems.memoryCoreUnavailable,
} as const;

const writeProblems = {
  ...readProblems,
  MemoryCorePushError: problems.memoryCoreNotPushed,
  InvalidInputError: problems.invalidInput,
} as const;

export const memoryHandlers = HttpApiBuilder.group(
  CommsApi,
  'memory',
  Effect.fn(function* (handlers) {
    const memory = yield* MemoryInbound;
    const memoryCoreSettings = yield* MemoryCoreSettingsInbound;

    return handlers
      .handle('todos', () => memory.todos.pipe(Effect.catchTags(readProblems)))
      .handle('notes', ({ query }) => memory.notes(query).pipe(Effect.catchTags(readProblems)))
      .handle('createNote', ({ payload: { id, ...input } }) =>
        memory
          .createNote(id, input)
          .pipe(Effect.catchTags({ ...writeProblems, NoteExistsError: problems.noteExists })),
      )
      .handle('replaceNote', ({ params, payload }) =>
        memory
          .replaceNote(params.id, payload)
          .pipe(Effect.catchTags({ ...writeProblems, NoteNotFoundError: problems.noteNotFound })),
      )
      .handle('deleteNote', ({ params }) =>
        memory.deleteNote(params.id).pipe(
          Effect.catchTags({
            ...readProblems,
            MemoryCorePushError: problems.memoryCoreNotPushed,
            NoteNotFoundError: problems.noteNotFound,
          }),
        ),
      )
      .handle('note', ({ params }) =>
        memory
          .note(params.id)
          .pipe(Effect.catchTags({ ...readProblems, NoteNotFoundError: problems.noteNotFound })),
      )
      .handle('changes', () => memory.changes.pipe(Effect.catchTags(readProblems)))
      .handle('settings', () => memoryCoreSettings.settings)
      .handle('saveSettings', ({ payload }) =>
        memoryCoreSettings.save(payload).pipe(
          Effect.catchTags({
            InvalidInputError: problems.invalidInput,
            GitHostRefusedError: problems.memoryCoreRefused,
            MemoryCoreError: problems.memoryCoreUnavailable,
            MemoryCoreMoveRefusedError: problems.memoryCoreMoveRefused,
            MemoryCoreSettingsStoreError: problems.memoryCoreSettingsUnavailable,
          }),
        ),
      );
  }),
);
