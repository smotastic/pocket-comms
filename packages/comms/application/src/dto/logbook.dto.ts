import type { LogbookKind } from '@pocket-comms/comms-domain';

/** One entry as the owner reads it; its details stay in the server. */
export interface LogbookEntryDto {
  readonly id: string;
  readonly seq: number;
  readonly at: number;
  readonly kind: LogbookKind;
  readonly type: string;
  readonly planet: string | undefined;
  readonly text: string;
}

/** One page of the logbook, newest first; `next` reads the older entries. */
export interface LogbookPageDto {
  readonly setUp: boolean;
  readonly entries: ReadonlyArray<LogbookEntryDto>;
  readonly next: number | undefined;
}

/** Which page to read: of one planet, of one kind, older than `before`. */
export interface LogbookPageInput {
  readonly planet?: string | undefined;
  readonly kind?: LogbookKind | undefined;
  readonly before?: number | undefined;
}

/** The logbook has new entries, the newest written `at`; none at first. */
export interface LogbookChangeDto {
  readonly at: number | null;
}
