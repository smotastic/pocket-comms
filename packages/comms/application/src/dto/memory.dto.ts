import type { EntryKind, TodoState } from '@pocket-comms/comms-domain';
import type { FileChange } from '../ports/memory-core.outbound.port.js';
import type { TodoSummaryDto } from './todo.dto.js';

// The memory core screen (spec 052): to-dos per alert, notes and recent changes.

/** One alert's row: its latest firing, its state and how many to-dos the alert made. */
export interface MemoryTodoRowDto extends TodoSummaryDto {
  readonly state: TodoState;
  readonly firings: number;
}

/** Every to-do as rows per alert, newest first; `configured` is false without a memory core. */
export interface MemoryTodoListDto {
  readonly configured: boolean;
  readonly rows: ReadonlyArray<MemoryTodoRowDto>;
}

export interface NoteSummaryDto {
  readonly id: string;
  readonly title: string;
  /** One line that says what the note holds; empty for a note from before spec 055. */
  readonly summary: string;
  /** The planet the note is about; null for every planet. */
  readonly planet: string | null;
  readonly tags: ReadonlyArray<string>;
  /** When the note was made, as an ISO time. */
  readonly created: string;
  /** When the note last changed, as an ISO time. */
  readonly updated: string;
}

/** Every note, newest first. */
export interface NoteListDto {
  readonly configured: boolean;
  readonly notes: ReadonlyArray<NoteSummaryDto>;
}

/** An entry a note's wiki link names. */
export interface NoteLinkDto {
  readonly id: string;
  readonly kind: EntryKind;
  readonly title: string;
}

/** One note with its Markdown body and the entries its wiki links name; unknown ids are left out. */
export interface NoteDto extends NoteSummaryDto {
  readonly body: string;
  readonly links: ReadonlyArray<NoteLinkDto>;
}

/** One entry a commit changed. */
export interface MemoryChangeDto {
  readonly commit: string;
  /** When the commit was made, as an ISO time. */
  readonly at: string;
  readonly id: string;
  readonly kind: EntryKind;
  readonly change: FileChange;
  /** The entry's current title, or its id when it is gone or cannot be read. */
  readonly title: string;
  /** Whether the entry is in the memory core now. */
  readonly exists: boolean;
}

/** The changes of the latest commits that change an entry, newest first. */
export interface MemoryChangesDto {
  readonly configured: boolean;
  readonly changes: ReadonlyArray<MemoryChangeDto>;
}
