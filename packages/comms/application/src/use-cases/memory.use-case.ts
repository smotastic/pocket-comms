import {
  entryOfPath,
  noteTitle,
  todoGroups,
  todoStateOf,
  wikiLinkIds,
  type Entry,
  type Note,
  type Todo,
} from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import type {
  MemoryChangeDto,
  MemoryChangesDto,
  MemoryTodoListDto,
  NoteDto,
  NoteListDto,
  NoteSummaryDto,
} from '../dto/memory.dto.js';
import { NoteNotFoundError } from '../errors.js';
import { MemoryCoreOutbound } from '../ports/memory-core.outbound.port.js';
import { summaryOf } from './todos.use-case.js';

// The memory core screen (spec 052): every to-do as one row per alert, the notes, and the changes
// of the latest commits. Reads only; a read repeats a pull that is no longer fresh.

/** How many commits the Changes tab shows. */
const CHANGES_LIMIT = 50;

const isTodo = (entry: Entry): entry is Todo => entry.kind === 'todo';
const isNote = (entry: Entry): entry is Note => entry.kind === 'note';

const titleOf = (entry: Entry) => (isTodo(entry) ? entry.title : noteTitle(entry));

const noteSummaryOf = (note: Note): NoteSummaryDto => ({
  id: note.id,
  title: noteTitle(note),
  tags: note.tags,
  created: note.created,
});

export const makeMemory = Effect.gen(function* () {
  const memoryCore = yield* MemoryCoreOutbound;

  const entries = Effect.map(memoryCore.entries(), (read) => read.entries);

  const todos = Effect.gen(function* () {
    if (!memoryCore.configured) return { configured: false, rows: [] } satisfies MemoryTodoListDto;
    const groups = todoGroups((yield* entries).filter(isTodo));
    return {
      configured: true,
      rows: groups.map(({ latest, firings }) => ({
        ...summaryOf(latest),
        state: todoStateOf(latest),
        firings,
      })),
    } satisfies MemoryTodoListDto;
  }).pipe(Effect.withSpan('Memory.todos'));

  const notes = Effect.gen(function* () {
    if (!memoryCore.configured) return { configured: false, notes: [] } satisfies NoteListDto;
    const all = (yield* entries)
      .filter(isNote)
      .sort((a, b) => b.created.localeCompare(a.created) || a.id.localeCompare(b.id));
    return { configured: true, notes: all.map(noteSummaryOf) } satisfies NoteListDto;
  }).pipe(Effect.withSpan('Memory.notes'));

  const note = Effect.fn('Memory.note')(function* (id: string) {
    const all = yield* entries;
    const found = all.find((entry): entry is Note => isNote(entry) && entry.id === id);
    if (found === undefined) return yield* new NoteNotFoundError({ id });
    const byId = new Map(all.map((entry) => [entry.id, entry]));
    const links = wikiLinkIds(found.body).flatMap((linked) => {
      const entry = byId.get(linked);
      return entry === undefined ? [] : [{ id: entry.id, kind: entry.kind, title: titleOf(entry) }];
    });
    return { ...noteSummaryOf(found), body: found.body, links } satisfies NoteDto;
  });

  const changes = Effect.gen(function* () {
    if (!memoryCore.configured)
      return { configured: false, changes: [] } satisfies MemoryChangesDto;
    const byKey = new Map((yield* entries).map((entry) => [`${entry.kind}:${entry.id}`, entry]));
    const history = yield* memoryCore.history(CHANGES_LIMIT);
    const rows: Array<MemoryChangeDto> = [];
    for (const commit of history) {
      for (const file of commit.files) {
        const named = entryOfPath(file.path);
        if (named === undefined) continue;
        const current = byKey.get(`${named.kind}:${named.id}`);
        rows.push({
          commit: commit.sha,
          at: commit.at,
          id: named.id,
          kind: named.kind,
          change: file.change,
          title: current === undefined ? named.id : titleOf(current),
          exists: current !== undefined,
        });
      }
    }
    return { configured: true, changes: rows } satisfies MemoryChangesDto;
  }).pipe(Effect.withSpan('Memory.changes'));

  return { todos, notes, note, changes };
});
