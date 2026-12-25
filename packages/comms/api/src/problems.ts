import {
  conflictProblem,
  forbiddenProblem,
  notFoundProblem,
  payloadTooLargeProblem,
  serviceUnavailableProblem,
  unauthorizedProblem,
  validationProblem,
} from '@pocket-comms/backend-shared/http';
import type { FieldIssue } from '@pocket-comms/backend-shared';
import * as Effect from 'effect/Effect';

// One Problem Details response per tagged error of the use cases. The `type` URNs are part of
// the public contract: clients branch on them, so a slug never changes meaning.

export const forbidden = forbiddenProblem({
  slug: 'login-not-allowed',
  title: 'This login may not use pocket-comms',
  detail: 'Open the app through tailscale serve with the allowed Tailscale login.',
});

export const problems = {
  memoryCoreNotConfigured: () =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'memory-core-not-configured',
        title: 'The instance has no memory core',
        detail: 'Set the memory core in Settings: its git host, its repository and a token.',
      }),
    ),
  memoryCoreUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'memory-core-unavailable',
        title: 'The memory core cannot be written',
        detail: error.reason,
      }),
    ),
  memoryCoreNotPushed: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'memory-core-not-pushed',
        title: 'The change is saved but not pushed',
        detail: `${error.reason} The next change pushes it.`,
      }),
    ),
  todoNotFound: (error: { readonly id: string }) =>
    Effect.fail(
      notFoundProblem({
        slug: 'todo-not-found',
        title: 'To-do not found',
        detail: `The memory core has no to-do ${error.id}.`,
      }),
    ),
  noteNotFound: (error: { readonly id: string }) =>
    Effect.fail(
      notFoundProblem({
        slug: 'note-not-found',
        title: 'Note not found',
        detail: `The memory core has no note ${error.id}.`,
      }),
    ),
  noteExists: (error: { readonly id: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'note-exists',
        title: 'The note exists',
        detail: `The memory core has a note ${error.id} already; replace it with PUT /api/v1/memory/notes/${error.id}.`,
      }),
    ),
  investigationExists: (error: { readonly id: string; readonly branch: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'investigation-exists',
        title: 'The to-do has an investigation',
        detail: `${error.id} is investigated on ${error.branch}.`,
      }),
    ),
  logbookUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'logbook-unavailable',
        title: 'The logbook cannot be read',
        detail: error.reason,
      }),
    ),
  agentNotFound: (error: { readonly ref: string }) =>
    Effect.fail(
      notFoundProblem({
        slug: 'agent-not-found',
        title: 'Agent not found',
        detail: `No live agent is named ${error.ref}.`,
      }),
    ),
  subagentNotFound: (error: { readonly ref: string; readonly subagent: string }) =>
    Effect.fail(
      notFoundProblem({
        slug: 'subagent-not-found',
        title: 'Subagent not found',
        detail: `${error.ref} has no subagent ${error.subagent}.`,
      }),
    ),
  conversationUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      notFoundProblem({
        slug: 'conversation-unavailable',
        title: 'The agent has no conversation to show',
        detail: error.reason,
      }),
    ),
  herdrUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'herdr-unavailable',
        title: 'Herdr is not running',
        detail: error.reason,
      }),
    ),
  questionNotWaiting: (error: { readonly reason: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'question-not-waiting',
        title: 'The question is no longer waiting',
        detail: error.reason,
      }),
    ),
  herdrRejected: (error: { readonly code: string; readonly message: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'agent-refused-input',
        title: 'The agent did not take the input',
        detail: `${error.message} (${error.code})`,
      }),
    ),
  branchExists: (error: { readonly branch: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'branch-exists',
        title: 'The branch exists already',
        detail: `${error.branch} exists locally or on origin. Choose another name.`,
      }),
    ),
  planetGitFailed: (error: { readonly planet: string; readonly reason: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'planet-git-failed',
        title: 'git could not prepare the planet',
        detail: `${error.planet}: ${error.reason}`,
      }),
    ),
  worktreeRefused: (error: { readonly code: string; readonly message: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'worktree-refused',
        title: 'Herdr did not create the worktree',
        detail: `${error.message} (${error.code})`,
      }),
    ),
  notAWorktree: (error: { readonly ref: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'not-a-worktree',
        title: 'The agent is not in a worktree',
        detail: `${error.ref} does not work in a linked worktree of a planet, so the app does not close it.`,
      }),
    ),
  worktreeHasChanges: (error: { readonly ref: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'worktree-has-changes',
        title: 'The worktree has changes',
        detail: `The worktree of ${error.ref} has uncommitted or untracked changes. Close it with force to discard them.`,
      }),
    ),
  worktreeNotRemoved: (error: { readonly code: string; readonly message: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'worktree-not-removed',
        title: 'Herdr did not remove the worktree',
        detail: `${error.message} (${error.code})`,
      }),
    ),
  planetNotFound: (error: { readonly planet: string }) =>
    Effect.fail(
      notFoundProblem({
        slug: 'planet-not-found',
        title: 'Planet not found',
        detail: `${error.planet} is not a planet.`,
      }),
    ),
  repositoryNotFound: (error: { readonly name: string }) =>
    Effect.fail(
      notFoundProblem({
        slug: 'repository-not-found',
        title: 'Repository not found',
        detail: `${error.name} is not a git repository below the repositories root.`,
      }),
    ),
  planetExists: (error: { readonly planet: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'planet-exists',
        title: 'The planet is registered already',
        detail: `${error.planet} is a planet already.`,
      }),
    ),
  forgeNotSupported: (error: { readonly planet: string; readonly host: string | undefined }) =>
    Effect.fail(
      conflictProblem({
        slug: 'forge-not-supported',
        title: "The planet's forge is not supported",
        detail: `${error.host ?? 'Its origin'} is ${error.host === undefined ? 'not a repository URL' : 'a forge Pocket Comms does not support'}, so ${error.planet} stays at manual.`,
      }),
    ),
  planetRefused: (error: { readonly reason: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'planet-refused',
        title: 'The planet cannot do that now',
        detail: error.reason,
      }),
    ),
  missionRefused: (error: { readonly reason: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'mission-refused',
        title: 'The issue cannot be sent on a mission',
        detail: error.reason,
      }),
    ),
  missionModelRefused: (error: { readonly reason: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'mission-model-refused',
        title: "The mission's model cannot be changed",
        detail: error.reason,
      }),
    ),
  missionQueueChanged: (error: { readonly reason: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'mission-queue-changed',
        title: 'The mission queue changed',
        detail: error.reason,
      }),
    ),
  missionNotFound: (error: { readonly id: string }) =>
    Effect.fail(
      notFoundProblem({
        slug: 'mission-not-found',
        title: 'Mission not found',
        detail: `No mission ${error.id} allows this now.`,
      }),
    ),
  autopilotUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'autopilot-unavailable',
        title: 'Autopilot cannot be kept',
        detail: error.reason,
      }),
    ),
  missionsUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'missions-unavailable',
        title: 'The missions cannot be kept',
        detail: error.reason,
      }),
    ),
  planetsUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'planets-unavailable',
        title: 'The planets cannot be kept',
        detail: error.reason,
      }),
    ),
  noForge: (error: { readonly planet: string; readonly reason?: string | undefined }) =>
    Effect.fail(
      conflictProblem({
        slug: 'no-forge',
        title: 'The planet has no forge Pocket Comms can reach',
        detail:
          error.reason ?? `The origin of ${error.planet} is on no forge Pocket Comms can reach.`,
      }),
    ),
  forgeNotReachable: (error: { readonly reason?: string | undefined }) =>
    Effect.fail(
      conflictProblem({
        slug: 'forge-not-reachable',
        title: 'The forge cannot be reached',
        detail: error.reason ?? "The forge's CLI on this machine cannot reach the forge.",
      }),
    ),
  forgeUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'forge-unavailable',
        title: 'The forge cannot be read',
        detail: error.reason,
      }),
    ),
  issueNotFound: (error: { readonly number: number }) =>
    Effect.fail(
      notFoundProblem({
        slug: 'issue-not-found',
        title: 'Issue not found',
        detail: `The repository has no issue #${error.number}.`,
      }),
    ),
  issueClosed: (error: { readonly number: number }) =>
    Effect.fail(
      conflictProblem({
        slug: 'issue-closed',
        title: 'The issue is closed',
        detail: `Issue #${error.number} is closed, so there is nothing to implement.`,
      }),
    ),
  brainstormNotSetUp: (error: { readonly reason: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'brainstorm-not-set-up',
        title: 'The brainstorm is not set up',
        detail: error.reason,
      }),
    ),
  brainstormBusy: () =>
    Effect.fail(
      conflictProblem({
        slug: 'brainstorm-busy',
        title: 'Pi is still answering',
        detail: 'Wait until Pi has answered, then send again.',
      }),
    ),
  proposalNotFound: (error: { readonly id: string }) =>
    Effect.fail(
      notFoundProblem({
        slug: 'proposal-not-found',
        title: 'Proposal not found',
        detail: `The brainstorm has no proposal ${error.id}.`,
      }),
    ),
  proposalDecided: (error: { readonly id: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'proposal-decided',
        title: 'The proposal was decided already',
        detail: `The proposal ${error.id} was created or discarded already.`,
      }),
    ),
  issueChanged: (error: { readonly number: number }) =>
    Effect.fail(
      conflictProblem({
        slug: 'issue-changed',
        title: 'The issue changed',
        detail: `Issue #${error.number} changed since Pi read it, so the edit was not applied. Discard it and ask Pi to read the issue again.`,
      }),
    ),
  speechNotSetUp: () =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'speech-not-set-up',
        title: 'Voice messages are not set up',
        detail: 'Set COMMS_SPEECH_URL and COMMS_SPEECH_MODEL on the server.',
      }),
    ),
  speechUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'speech-unavailable',
        title: 'The voice message was not transcribed',
        detail: error.reason,
      }),
    ),
  imageNotSaved: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'image-not-saved',
        title: 'The image was not kept',
        detail: error.reason,
      }),
    ),
  quickRepliesUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'quick-replies-unavailable',
        title: 'The quick replies cannot be kept',
        detail: error.reason,
      }),
    ),
  modelSettingsUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'model-settings-unavailable',
        title: 'The model defaults cannot be kept',
        detail: error.reason,
      }),
    ),
  agentBusy: (error: { readonly reason: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'agent-busy',
        title: 'The agent is busy',
        detail: error.reason,
      }),
    ),
  imageNotFound: (error: { readonly id: string }) =>
    Effect.fail(
      notFoundProblem({
        slug: 'image-not-found',
        title: 'Image not found',
        detail: `No image ${error.id} is kept; images go after 30 days.`,
      }),
    ),
  pullRequestNotFound: (error: {
    readonly owner: string;
    readonly name: string;
    readonly number: number;
  }) =>
    Effect.fail(
      notFoundProblem({
        slug: 'pull-request-not-found',
        title: 'Pull request not found',
        detail: `${error.owner}/${error.name} #${error.number} is not a pull request its forge can read, or not one attached to this agent.`,
      }),
    ),
  invalidPullRequest: (error: { readonly reason: string }) =>
    Effect.fail(validationProblem([{ field: 'url', message: error.reason }])),
  noConversation: (error: { readonly ref: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'no-conversation',
        title: 'The agent has no conversation',
        detail: `${error.ref} has no conversation to attach to.`,
      }),
    ),
  pullRequestListFull: (error: { readonly limit: number }) =>
    Effect.fail(
      conflictProblem({
        slug: 'pull-request-list-full',
        title: 'The agent has the most pull requests it may have',
        detail: `An agent keeps at most ${error.limit} pull requests. Remove one first.`,
      }),
    ),
  pullRequestsUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'pull-requests-unavailable',
        title: 'The attached pull requests cannot be kept',
        detail: error.reason,
      }),
    ),
  taskStartsUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'task-starts-unavailable',
        title: 'The task starts cannot be kept',
        detail: error.reason,
      }),
    ),
  noTaskStart: (error: { readonly ref: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'no-task-start',
        title: 'There is no task to send',
        detail: `The worktree of ${error.ref} has no task start whose prompt was not delivered.`,
      }),
    ),
  agentNotReady: (error: { readonly ref: string; readonly status: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'agent-not-ready',
        title: 'The agent does not take a prompt now',
        detail:
          error.status === 'blocked'
            ? `${error.ref} waits for an answer. Answer it first, then send the task.`
            : `${error.ref} is ${error.status}, not idle and ready. Send the task when it is.`,
      }),
    ),
  deliveryUncertain: (error: { readonly ref: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'delivery-uncertain',
        title: 'The task may have arrived already',
        detail: `Check the conversation of ${error.ref}, then send the task anyway if it is missing.`,
      }),
    ),
  worktreeNotFound: (error: { readonly branch: string }) =>
    Effect.fail(
      notFoundProblem({
        slug: 'worktree-not-found',
        title: 'No worktree of the issue is on this branch',
        detail: `The planet has no linked worktree of this issue on ${error.branch}.`,
      }),
    ),
  worktreeBusy: (error: { readonly branch: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'worktree-busy',
        title: 'The worktree has an agent',
        detail: `The worktree on ${error.branch} has a live agent, or one is starting. Open its conversation instead.`,
      }),
    ),
  invalidInput: (error: { readonly issues: ReadonlyArray<FieldIssue> }) =>
    Effect.fail(validationProblem(error.issues)),
  memoryCoreRefused: (error: { readonly reason: string }) =>
    Effect.fail(
      validationProblem([{ field: 'url', message: error.reason }], {
        slug: 'memory-core-setting-refused',
        title: 'The memory core setting was refused',
        detail: error.reason,
      }),
    ),
  memoryCoreMoveRefused: (error: { readonly reason: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'memory-core-move-refused',
        title: 'The memory core cannot move now',
        detail: error.reason,
      }),
    ),
  memoryCoreSettingsUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'memory-core-settings-unavailable',
        title: 'The memory core setting cannot be kept',
        detail: error.reason,
      }),
    ),
  instanceSettingsUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'instance-settings-unavailable',
        title: 'The settings cannot be kept',
        detail: error.reason,
      }),
    ),
  restartUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      conflictProblem({
        slug: 'restart-unavailable',
        title: 'The server cannot restart itself',
        detail: error.reason,
      }),
    ),
  homeCertificateUnavailable: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'home-certificate-unavailable',
        title: "The home listener's certificate cannot be made",
        detail: error.reason,
      }),
    ),
  buddyTokenRefused: () =>
    Effect.fail(
      unauthorizedProblem({
        slug: 'buddy-token-refused',
        title: 'The buddy token is missing, unknown or revoked',
        detail: 'Make a buddy token in Settings and set it up on the pocket buddy.',
      }),
    ),
  voiceMessageTooLarge: (error: { readonly maxBytes: number }) =>
    Effect.fail(
      payloadTooLargeProblem({
        slug: 'voice-message-too-large',
        title: 'The voice message is too large',
        detail: `A voice message may have at most ${error.maxBytes} bytes; do not send it again.`,
      }),
    ),
  firmwareNotFound: (error: { readonly board: string; readonly version?: string | undefined }) =>
    Effect.fail(
      notFoundProblem({
        slug: 'firmware-not-found',
        title: 'There is no such release firmware',
        detail:
          error.version === undefined
            ? `The board ${error.board} has no release firmware.`
            : `The board ${error.board} has no release firmware of version ${error.version}.`,
      }),
    ),
  // The reason names the forge's address and login, so it stays in the server's log.
  firmwareTryAgain: () =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'firmware-try-again',
        title: 'The release firmware cannot be read now',
        detail: 'Ask again later.',
      }),
    ),
  tryAgainLater: (error: { readonly reason: string }) =>
    Effect.fail(
      serviceUnavailableProblem({
        slug: 'voice-message-try-again',
        title: 'The voice message cannot be delivered now',
        detail: error.reason,
      }),
    ),
};
