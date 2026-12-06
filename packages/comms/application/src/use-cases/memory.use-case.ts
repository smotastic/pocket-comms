import {
  entryOfPath,
  InvalidInputError,
  isEntryId,
  noteMatches,
  noteTitle,
  parseNoteInput,
  todoGroups,
  todoStateOf,
  wikiLinkIds,
  type Entry,
  type Note,
  type NoteFilter,
  type NoteInput,
  type Todo,
} from '@pocket-comms/comms-domain';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
import * as Semaphore from 'effect/Semaphore';
import type {
  MemoryChangeDto,
  MemoryChangesDto,
  MemoryTodoListDto,
  NoteDto,
  NoteListDto,
  NoteSummaryDto,
} from '../dto/memory.dto.js';
import { NoteExistsError, NoteNotFoundError } from '../errors.js';
import { MemoryCoreOutbound } from '../ports/memory-core.outbound.port.js';
import { makePlanetRegistry } from './planet-registry.js';
import { summaryOf } from './todos.use-case.js';

// The memory core screen (spec 052): every to-do as one row per alert, the notes, and the changes
// of the latest commits; a read repeats a pull that is no longer fresh. And the notes agents and
// the brainstorm keep (spec 055): each write reads fresh and commits under one lock, so two writes
// of notes never race.

/** How many commits the Changes tab shows. */
const CHANGES_LIMIT = 50;

const isTodo = (entry: Entry): entry is Todo => entry.kind === 'todo';
const isNote = (entry: Entry): entry is Note => entry.kind === 'note';

const titleOf = (entry: Entry) => (isTodo(entry) ? entry.title : noteTitle(entry));

const noteSummaryOf = (note: Note): NoteSummaryDto => ({
  id: note.id,
  title: noteTitle(note),
  summary: note.summary,
  planet: note.planet ?? null,
  tags: note.tags,
  created: note.created,
  updated: note.updated,
});

export const makeMemory = Effect.gen(function* () {
  const memoryCore = yield* MemoryCoreOutbound;
  const { planets } = yield* makePlanetRegistry;
  const lock = yield* Semaphore.make(1);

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

  const notes = Effect.fn('Memory.notes')(function* (filter: NoteFilter = {}) {
    if (!memoryCore.configured) return { configured: false, notes: [] } satisfies NoteListDto;
    const all = (yield* entries)
      .filter(isNote)
      .filter((note) => noteMatches(note, filter))
      .sort((a, b) => b.created.localeCompare(a.created) || a.id.localeCompare(b.id));
    return { configured: true, notes: all.map(noteSummaryOf) } satisfies NoteListDto;
  });

  const noteOf = (all: ReadonlyArray<Entry>, found: Note) => {
    const byId = new Map(all.map((entry) => [entry.id, entry]));
    const links = wikiLinkIds(found.body).flatMap((linked) => {
      const entry = byId.get(linked);
      return entry === undefined ? [] : [{ id: entry.id, kind: entry.kind, title: titleOf(entry) }];
    });
    return { ...noteSummaryOf(found), body: found.body, links } satisfies NoteDto;
  };

  const findNote = (all: ReadonlyArray<Entry>, id: string) =>
    all.find((entry): entry is Note => isNote(entry) && entry.id === id);

  const note = Effect.fn('Memory.note')(function* (id: string) {
    const all = yield* entries;
    const found = findNote(all, id);
    if (found === undefined) return yield* new NoteNotFoundError({ id });
    return noteOf(all, found);
  });

  /** The content of a write when the id and the input pass their checks. */
  const checked = Effect.fnUntraced(function* (id: string, input: NoteInput) {
    if (!isEntryId(id)) {
      return yield* new InvalidInputError({
        issues: [
          {
            field: 'id',
            message: 'Give an id of letters, digits, ., _ or - (up to 100 characters).',
          },
        ],
      });
    }
    const names = new Set((yield* planets).map((planet) => planet.name));
    const content = parseNoteInput(input, names);
    return Result.isFailure(content) ? yield* content.failure : content.success;
  });

  const now = Effect.map(Clock.currentTimeMillis, (millis) => new Date(millis).toISOString());

  /** Writes one note under the lock, after a fresh read, and returns it with its links. */
  const writeNote = (next: Note, all: ReadonlyArray<Entry>, message: string) =>
    Effect.as(
      memoryCore.write({ entries: [next] }, message),
      noteOf([...all.filter((entry) => !(isNote(entry) && entry.id === next.id)), next], next),
    );

  const createNote = Effect.fn('Memory.createNote')(function* (id: string, input: NoteInput) {
    const content = yield* checked(id, input);
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const read = yield* memoryCore.entries({ fresh: true });
        // Case-blind, so a disk that ignores case never overwrites `foo.md` with `Foo`.
        const taken = [...read.noteFileIds].some((each) => each.toLowerCase() === id.toLowerCase());
        if (taken) return yield* new NoteExistsError({ id });
        const at = yield* now;
        const created: Note = { id, kind: 'note', created: at, updated: at, ...content };
        return yield* writeNote(created, read.entries, `Add note ${id}`);
      }),
    );
  });

  const replaceNote = Effect.fn('Memory.replaceNote')(function* (id: string, input: NoteInput) {
    const content = yield* checked(id, input);
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const read = yield* memoryCore.entries({ fresh: true });
        const found = findNote(read.entries, id);
        if (found === undefined) return yield* new NoteNotFoundError({ id });
        const replaced: Note = { ...found, ...content, updated: yield* now };
        return yield* writeNote(replaced, read.entries, `Change note ${id}`);
      }),
    );
  });

  const deleteNote = Effect.fn('Memory.deleteNote')(function* (id: string) {
    yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const read = yield* memoryCore.entries({ fresh: true });
        if (findNote(read.entries, id) === undefined) return yield* new NoteNotFoundError({ id });
        yield* memoryCore.write(
          { entries: [], removed: [{ kind: 'note', id }] },
          `Remove note ${id}`,
        );
      }),
    );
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

  return { todos, notes, note, createNote, replaceNote, deleteNote, changes };
});
