// The LOG tab (spec 061, requirements 6 to 8): which entries to read, and paging to older ones.
// The logbook filters by one kind at a time, so a kind chip chooses one kind or, chosen again, all.

export const KINDS = ['planets', 'preflight', 'missions', 'autopilot', 'agents'] as const;
export type Kind = (typeof KINDS)[number];

export interface LogEntry {
  readonly id: string;
  readonly at: number;
  readonly kind: Kind;
  readonly planet?: string | undefined;
  readonly text: string;
}

export interface LogFilter {
  /** None means all kinds. */
  readonly kind: Kind | undefined;
  /** None means every planet. */
  readonly planet: string | undefined;
}

export interface LogQuery {
  readonly kind?: Kind;
  readonly planet?: string;
  readonly before?: number;
}

/** The query for a page of the filter, older than `before` when given. */
export const queryOf = (filter: LogFilter, before?: number): LogQuery => ({
  ...(filter.kind === undefined ? {} : { kind: filter.kind }),
  ...(filter.planet === undefined ? {} : { planet: filter.planet }),
  ...(before === undefined ? {} : { before }),
});

/** A chip chosen again clears the choice. */
export const chooseKind = (current: Kind | undefined, kind: Kind): Kind | undefined =>
  current === kind ? undefined : kind;

/** Adds an older page under the entries shown; an entry shown already is not added twice. */
export const appendOlder = (
  shown: ReadonlyArray<LogEntry>,
  older: ReadonlyArray<LogEntry>,
): ReadonlyArray<LogEntry> => {
  const ids = new Set(shown.map((entry) => entry.id));
  return [...shown, ...older.filter((entry) => !ids.has(entry.id))];
};
