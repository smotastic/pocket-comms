import type { AgentStatus } from '@pocket-comms/comms-domain';
import * as Data from 'effect/Data';

// Failures that the use cases and outbound ports report. Input rule failures live in the domain.

/** No live agent has this name or pane id. */
export class AgentNotFoundError extends Data.TaggedError('AgentNotFoundError')<{
  readonly ref: string;
}> {}

/** The multiplexer cannot be reached, or it answered something the app cannot read. */
export class MultiplexerUnavailableError extends Data.TaggedError('MultiplexerUnavailableError')<{
  readonly reason: string;
}> {}

/** The multiplexer refused a command for an agent, such as a prompt to one that is not ready. */
export class MultiplexerRejectedError extends Data.TaggedError('MultiplexerRejectedError')<{
  readonly ref: string;
  readonly code: string;
  readonly message: string;
}> {}

/** The agent's workspace is not a linked worktree of a planet, so the app may not close it. */
export class NotAWorktreeError extends Data.TaggedError('NotAWorktreeError')<{
  readonly ref: string;
}> {}

/** The agent's worktree has uncommitted or untracked changes that removing it would lose. */
export class WorktreeHasChangesError extends Data.TaggedError('WorktreeHasChangesError')<{
  readonly ref: string;
}> {}

/** The agent has no session file the app can show as a brainstorm. */
export class ConversationUnavailableError extends Data.TaggedError('ConversationUnavailableError')<{
  readonly ref: string;
  readonly reason: string;
}> {}

/**
 * The agent's question is no longer waiting as the owner saw it: it was answered, it moved on, or
 * the agent's screen does not show it.
 */
export class QuestionNotWaitingError extends Data.TaggedError('QuestionNotWaitingError')<{
  readonly ref: string;
  readonly reason: string;
}> {}

/** The agent's session has no subagent by that id, or its agent has no subagents at all. */
export class SubagentNotFoundError extends Data.TaggedError('SubagentNotFoundError')<{
  readonly ref: string;
  readonly subagent: string;
}> {}

/** Git could not prepare the planet, such as a failed fetch or no default remote branch. */
export class RepositoryGitError extends Data.TaggedError('RepositoryGitError')<{
  readonly planet: string;
  readonly reason: string;
}> {}

/** The branch of a new worktree exists already, locally or on `origin`. */
export class BranchExistsError extends Data.TaggedError('BranchExistsError')<{
  readonly branch: string;
}> {}

/** No planet of the repositories root has this name. */
export class PlanetNotFoundError extends Data.TaggedError('PlanetNotFoundError')<{
  readonly planet: string;
}> {}

/**
 * The planet's `origin` has no forge Pocket Comms can reach (spec 067); `reason` says why and
 * names the command that fixes it, when the origin names a host.
 */
export class NoForgeError extends Data.TaggedError('NoForgeError')<{
  readonly planet: string;
  readonly reason?: string | undefined;
}> {}

/**
 * The forge's CLI cannot act for the repository: it is not installed, has no login for its host,
 * or the forge is not supported yet (spec 067). `reason` names the fix.
 */
export class ForgeNotReachableError extends Data.TaggedError('ForgeNotReachableError')<{
  readonly reason?: string | undefined;
}> {}

/**
 * The forge cannot be reached, answered an error, refused the login or does not know the
 * repository. `reason` is the forge's; it never holds a token.
 */
export class ForgeUnavailableError extends Data.TaggedError('ForgeUnavailableError')<{
  readonly reason: string;
}> {}

/** The repository has no issue with this number; a pull request counts as none. */
export class IssueNotFoundError extends Data.TaggedError('IssueNotFoundError')<{
  readonly number: number;
}> {}

/**
 * The forge has no such pull request, or its login cannot read it (spec 031); also a pull
 * request an agent has not attached.
 */
export class PullRequestNotFoundError extends Data.TaggedError('PullRequestNotFoundError')<{
  readonly owner: string;
  readonly name: string;
  readonly number: number;
}> {}

/** The input does not name a pull request on a planet's forge; `reason` says why. */
export class InvalidPullRequestError extends Data.TaggedError('InvalidPullRequestError')<{
  readonly reason: string;
}> {}

/** The agent has no session id, so it has no conversation to attach a pull request to. */
export class NoConversationError extends Data.TaggedError('NoConversationError')<{
  readonly ref: string;
}> {}

/** The file of attached pull requests cannot be read or written; a broken file is never replaced. */
export class PullRequestsStoreError extends Data.TaggedError('PullRequestsStoreError')<{
  readonly reason: string;
}> {}

/** The planets file cannot be written. */
export class PlanetsStoreError extends Data.TaggedError('PlanetsStoreError')<{
  readonly reason: string;
}> {}

/** No repository below the root has this name. */
export class RepositoryNotFoundError extends Data.TaggedError('RepositoryNotFoundError')<{
  readonly name: string;
}> {}

/** The repository is a planet already. */
export class PlanetExistsError extends Data.TaggedError('PlanetExistsError')<{
  readonly planet: string;
}> {}

/** The planet's forge is one Pocket Comms does not support, so only manual may be chosen. */
export class ForgeNotSupportedError extends Data.TaggedError('ForgeNotSupportedError')<{
  readonly planet: string;
  /** The host of the planet's origin; none when it has no repository URL. */
  readonly host: string | undefined;
}> {}

/** The file of task starts cannot be read or written; a broken file is never replaced. */
export class TaskStartsStoreError extends Data.TaggedError('TaskStartsStoreError')<{
  readonly reason: string;
}> {}

/** The agent is not idle and ready for input, so a task start's prompt is not sent to it. */
export class AgentNotReadyError extends Data.TaggedError('AgentNotReadyError')<{
  readonly ref: string;
  readonly status: AgentStatus;
}> {}

/** The prompt may have arrived already, so it is sent again only when the owner says so. */
export class DeliveryUncertainError extends Data.TaggedError('DeliveryUncertainError')<{
  readonly ref: string;
}> {}

/** The agent's worktree has no task start and no issue whose task could be sent. */
export class NoTaskStartError extends Data.TaggedError('NoTaskStartError')<{
  readonly ref: string;
}> {}

/** No linked worktree of the planet is on the branch of this issue. */
export class WorktreeNotFoundError extends Data.TaggedError('WorktreeNotFoundError')<{
  readonly branch: string;
}> {}

/** The worktree has a live agent, or one is being started, so no second agent is started. */
export class WorktreeBusyError extends Data.TaggedError('WorktreeBusyError')<{
  readonly branch: string;
}> {}

/** The issue's title or body changed since Pi read it, so an edit would overwrite newer work. */
export class IssueChangedError extends Data.TaggedError('IssueChangedError')<{
  readonly number: number;
}> {}

/** The issue is closed, so there is nothing to implement. */
export class IssueClosedError extends Data.TaggedError('IssueClosedError')<{
  readonly number: number;
}> {}

/** The server has no model for the brainstorm; `reason` names the missing setting. */
export class BrainstormNotSetUpError extends Data.TaggedError('BrainstormNotSetUpError')<{
  readonly reason: string;
}> {}

/** Pi is still answering, so the brainstorm takes no new message or decision yet. */
export class BrainstormBusyError extends Data.TaggedError('BrainstormBusyError') {}

/** The brainstorm has no proposal with this id. */
export class ProposalNotFoundError extends Data.TaggedError('ProposalNotFoundError')<{
  readonly id: string;
}> {}

/** The proposal was decided already; it is decided once. */
export class ProposalDecidedError extends Data.TaggedError('ProposalDecidedError')<{
  readonly id: string;
}> {}

/** The image could not be kept, such as on a full disk; `reason` says why. */
export class ImageNotSavedError extends Data.TaggedError('ImageNotSavedError')<{
  readonly reason: string;
}> {}

/** The server keeps no image with this id: it never existed or was removed (spec 014). */
export class ImageNotFoundError extends Data.TaggedError('ImageNotFoundError')<{
  readonly id: string;
}> {}

/** The server cannot keep or read the owner's quick replies. */
export class QuickRepliesStoreError extends Data.TaggedError('QuickRepliesStoreError')<{
  readonly reason: string;
}> {}

/** The server cannot keep or read the owner's model defaults (spec 048). */
export class ModelSettingsStoreError extends Data.TaggedError('ModelSettingsStoreError')<{
  readonly reason: string;
}> {}

/** The agent is busy, so its model cannot change now (spec 048). */
export class AgentBusyError extends Data.TaggedError('AgentBusyError')<{
  readonly ref: string;
  readonly reason: string;
}> {}

/** The missions file cannot be written. */
export class MissionsStoreError extends Data.TaggedError('MissionsStoreError')<{
  readonly reason: string;
}> {}

/** The Autopilot file cannot be written (spec 038). */
export class AutopilotStoreError extends Data.TaggedError('AutopilotStoreError')<{
  readonly reason: string;
}> {}

/** An issue cannot be sent on a mission now; `reason` says why (spec 035). */
export class MissionRefusedError extends Data.TaggedError('MissionRefusedError')<{
  readonly reason: string;
}> {}

/** No mission has this id, or none is in a state that allows the request. */
export class MissionNotFoundError extends Data.TaggedError('MissionNotFoundError')<{
  readonly id: string;
}> {}

/** The mission bot could not do something on Gitea or in git; `reason` says what. */
export class MissionBotError extends Data.TaggedError('MissionBotError')<{
  readonly reason: string;
}> {}

/** pocket-cloud's deploy script could not be started (spec 036). */
export class DeployError extends Data.TaggedError('DeployError')<{
  readonly reason: string;
}> {}

/** The logbook cannot be read or written: its database failed. */
export class LogbookStoreError extends Data.TaggedError('LogbookStoreError')<{
  readonly reason: string;
}> {}

/** The instance has no memory core: the owner has not set one in Settings (spec 056). */
export class MemoryCoreNotConfiguredError extends Data.TaggedError(
  'MemoryCoreNotConfiguredError',
) {}

/** The memory core cannot be read or written; nothing was committed. */
export class MemoryCoreError extends Data.TaggedError('MemoryCoreError')<{
  readonly reason: string;
}> {}

/** The change is committed in the server's clone but not pushed; the next write pushes it. */
export class MemoryCorePushError extends Data.TaggedError('MemoryCorePushError')<{
  readonly reason: string;
}> {}

/** The memory core has no to-do with this id. */
export class TodoNotFoundError extends Data.TaggedError('TodoNotFoundError')<{
  readonly id: string;
}> {}

/** The memory core has no note with this id (spec 052). */
export class NoteNotFoundError extends Data.TaggedError('NoteNotFoundError')<{
  readonly id: string;
}> {}

/** The memory core has a note file with this id already (spec 055). */
export class NoteExistsError extends Data.TaggedError('NoteExistsError')<{
  readonly id: string;
}> {}

/** The to-do already has an investigation. */
export class InvestigationExistsError extends Data.TaggedError('InvestigationExistsError')<{
  readonly id: string;
  readonly branch: string;
}> {}

/** The git host refused the memory core's setting (spec 056); `reason` is written for the owner. */
export class GitHostRefusedError extends Data.TaggedError('GitHostRefusedError')<{
  readonly reason: string;
}> {}

/** The memory core cannot move to another repository now (spec 056, requirement 14). */
export class MemoryCoreMoveRefusedError extends Data.TaggedError('MemoryCoreMoveRefusedError')<{
  readonly reason: string;
}> {}

/** The memory core's setting file cannot be read or written (spec 056). */
export class MemoryCoreSettingsStoreError extends Data.TaggedError('MemoryCoreSettingsStoreError')<{
  readonly reason: string;
}> {}

/** A file of the settings folder cannot be read or written (ADR 0028). */
export class InstanceSettingsStoreError extends Data.TaggedError('InstanceSettingsStoreError')<{
  readonly reason: string;
}> {}

/** The server cannot restart itself: no service manager runs it. */
export class RestartUnavailableError extends Data.TaggedError('RestartUnavailableError')<{
  readonly reason: string;
}> {}

/** The home listener's certificate cannot be made or read (spec 070). */
export class HomeCertificateError extends Data.TaggedError('HomeCertificateError')<{
  readonly reason: string;
}> {}

/** A request to the home listener has no valid buddy token (spec 070). */
export class BuddyTokenRefusedError extends Data.TaggedError('BuddyTokenRefusedError') {}

/** A voice message too large for the home listener; the pocket buddy must not retry it. */
export class VoiceMessageTooLargeError extends Data.TaggedError('VoiceMessageTooLargeError')<{
  readonly maxBytes: number;
}> {}

/** The voice message could not be delivered now; the pocket buddy may try again (spec 070). */
export class TryAgainLaterError extends Data.TaggedError('TryAgainLaterError')<{
  readonly reason: string;
}> {}

/**
 * There is no such release firmware (spec 071): the board is unknown, its planet has no Gitea,
 * or no release has the firmware of this version.
 */
export class FirmwareNotFoundError extends Data.TaggedError('FirmwareNotFoundError')<{
  readonly board: string;
  readonly version?: string | undefined;
}> {}
