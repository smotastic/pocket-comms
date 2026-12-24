import type { Forge } from '@pocket-comms/comms-domain';
import type { AgentStatus, Recovery } from '@pocket-comms/comms-domain';
import type { TaskCreatedDto } from './task.dto.js';

/** A live agent in an issue's worktree. */
export interface IssueAgentDto {
  readonly ref: string;
  readonly status: AgentStatus;
}

/** A worktree on an issue's branch and its live agents. */
export interface IssueWorkDto {
  readonly branch: string;
  readonly agents: ReadonlyArray<IssueAgentDto>;
  /** What the worktree offers to recover (spec 032); none while a start runs. */
  readonly recovery: Recovery | undefined;
}

/** An open issue as the planet screen shows it. */
export interface IssueDto {
  readonly number: number;
  readonly title: string;
  readonly labels: ReadonlyArray<string>;
  readonly updatedAt: number;
  readonly url: string;
  /** The branch the issue suggests for its worktree. */
  readonly branch: string;
  readonly work: ReadonlyArray<IssueWorkDto>;
  /** It has the in-progress label or a worktree on it (spec 015). */
  readonly inProgress: boolean;
}

/** A planet's issues, or why the planet has none to show. */
export type IssueListDto =
  | {
      readonly _tag: 'Listed';
      readonly repository: {
        readonly forge: Forge;
        readonly owner: string;
        readonly name: string;
        readonly url: string;
      };
      readonly issues: ReadonlyArray<IssueDto>;
    }
  /** The planet's origin has no forge Pocket Comms can reach; `reason` names the fix (spec 067). */
  | { readonly _tag: 'NoForge'; readonly reason: string | undefined }
  /** The forge's CLI cannot read the repository, such as without a login; `reason` says why. */
  | { readonly _tag: 'ForgeNotReachable'; readonly reason: string | undefined };

/** Close an issue of a planet. */
export interface CloseIssueInput {
  readonly planet: string;
  readonly number: number;
}

/** The task an issue started; `markNote` says why the issue was not marked in progress. */
export interface IssueTaskCreatedDto extends TaskCreatedDto {
  readonly markNote: string | undefined;
}

/** Implement an issue of a planet on a new branch. */
export interface ImplementIssueInput {
  readonly planet: string;
  readonly number: number;
  readonly branch: string;
  /** Added to the agent's first prompt for this launch only (spec 021). */
  readonly additionalInformation?: string | undefined;
  /** Claude's model (spec 048); none starts it on the Settings default. */
  readonly model?: string | undefined;
}
