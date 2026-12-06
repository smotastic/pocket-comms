import type { TodoLink, TodoState, TodoStatus } from '@pocket-comms/comms-domain';
import type { TaskCreatedDto } from './task.dto.js';

/** A to-do as the lists show it (spec 051). */
export interface TodoSummaryDto {
  readonly id: string;
  readonly title: string;
  readonly source: 'alert';
  readonly planet: string;
  readonly status: TodoStatus;
  /** When the to-do was made, as an ISO time. */
  readonly created: string;
  /** When its alert resolved, as an ISO time. */
  readonly resolved: string | null;
  /** The investigation's branch and agent name. */
  readonly investigation: { readonly branch: string; readonly agent: string } | null;
}

/** One to-do with everything its screen shows. */
export interface TodoDto extends Omit<TodoSummaryDto, 'investigation'> {
  /** When the alert's firing started, as an ISO time. */
  readonly startsAt: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly description: string;
  readonly links: ReadonlyArray<TodoLink>;
  readonly diagnosis: string | null;
  /** The investigation, and whether its agent is live. */
  readonly investigation: {
    readonly branch: string;
    readonly agent: string;
    readonly live: boolean;
  } | null;
  /** The other firings of the same alert, newest first (spec 052). */
  readonly earlierFirings: ReadonlyArray<{
    readonly id: string;
    readonly state: TodoState;
    /** When the firing started, as an ISO time. */
    readonly startsAt: string;
  }>;
}

/** The open to-dos, newest first; `configured` is false without a memory core. */
export interface TodoListDto {
  readonly configured: boolean;
  readonly todos: ReadonlyArray<TodoSummaryDto>;
}

/** What a webhook's alerts did: the new to-dos and the changed ones, by id. */
export interface AlertsReceivedDto {
  readonly created: ReadonlyArray<string>;
  readonly changed: ReadonlyArray<string>;
}

/** What the owner asks for to investigate a to-do: the agent, and optionally its model. */
export interface InvestigateInput {
  readonly id: string;
  readonly agent: string;
  readonly model?: string | undefined;
}

/** The started investigation: the new task, and what did not happen after the start. */
export interface InvestigationStartedDto extends TaskCreatedDto {
  /** Why the to-do does not name the investigation, when its write failed. */
  readonly todoNote: string | undefined;
}
