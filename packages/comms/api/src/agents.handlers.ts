import { AgentsInbound } from '@pocket-comms/comms-application';
import { CommsApi } from '@pocket-comms/comms-contract';
import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import { HttpApiBuilder } from 'effect/http-api';
import { problems } from './problems.js';

/** Implements the `agents` group; the wire shapes equal the application DTOs. */
export const agentsHandlers = HttpApiBuilder.group(
  CommsApi,
  'agents',
  Effect.fn(function* (handlers) {
    const agentsInbound = yield* AgentsInbound;

    // The failures every lookup of an agent can have.
    const lookup = {
      AgentNotFoundError: problems.agentNotFound,
      MultiplexerUnavailableError: problems.herdrUnavailable,
    } as const;

    return handlers
      .handle('overview', () =>
        agentsInbound.overview.pipe(
          Effect.catchTags({ MultiplexerUnavailableError: problems.herdrUnavailable }),
        ),
      )
      .handle('overviewEvents', () =>
        Effect.succeed(
          agentsInbound.overviewChanges.pipe(Stream.map((data) => ({ event: 'overview', data }))),
        ),
      )
      .handle('agent', ({ params }) =>
        agentsInbound.agent(params.agent).pipe(Effect.catchTags(lookup)),
      )
      .handle('conversation', ({ params }) =>
        agentsInbound.conversation(params.agent).pipe(
          Effect.catchTags({
            ...lookup,
            ConversationUnavailableError: problems.conversationUnavailable,
          }),
        ),
      )
      .handle('agentEvents', ({ params }) =>
        agentsInbound
          .agentEvents(params.agent)
          .pipe(
            Effect.map(Stream.map((data) => ({ event: 'agent', data }))),
            Effect.catchTags(lookup),
          ),
      )
      .handle('subagent', ({ params }) =>
        agentsInbound
          .subagent(params.agent, params.subagent)
          .pipe(Effect.catchTags({ ...lookup, SubagentNotFoundError: problems.subagentNotFound })),
      )
      .handle('subagentEvents', ({ params }) =>
        agentsInbound
          .subagentEvents(params.agent, params.subagent)
          .pipe(
            Effect.map(Stream.map((data) => ({ event: 'subagent', data }))),
            Effect.catchTags({ ...lookup, SubagentNotFoundError: problems.subagentNotFound }),
          ),
      )
      .handle('screen', ({ params }) =>
        agentsInbound.screen(params.agent).pipe(
          Effect.map((text) => ({ text })),
          Effect.catchTags({ ...lookup, MultiplexerRejectedError: problems.herdrRejected }),
        ),
      )
      .handle('prompt', ({ params, payload }) =>
        agentsInbound.prompt(params.agent, payload.text, payload.imageIds ?? []).pipe(
          Effect.catchTags({
            ...lookup,
            MultiplexerRejectedError: problems.herdrRejected,
            InvalidInputError: problems.invalidInput,
          }),
        ),
      )
      .handle('keys', ({ params, payload }) =>
        agentsInbound.sendKeys(params.agent, payload.keys).pipe(
          Effect.catchTags({
            ...lookup,
            MultiplexerRejectedError: problems.herdrRejected,
            InvalidInputError: problems.invalidInput,
          }),
        ),
      )
      .handle('text', ({ params, payload }) =>
        agentsInbound.type(params.agent, payload.text).pipe(
          Effect.catchTags({
            ...lookup,
            MultiplexerRejectedError: problems.herdrRejected,
            InvalidInputError: problems.invalidInput,
          }),
        ),
      )
      .handle('answer', ({ params, payload }) =>
        agentsInbound.answer(params.agent, payload.call, payload.answers, payload.texts ?? []).pipe(
          Effect.catchTags({
            ...lookup,
            MultiplexerRejectedError: problems.herdrRejected,
            InvalidInputError: problems.invalidInput,
            QuestionNotWaitingError: problems.questionNotWaiting,
          }),
        ),
      )
      .handle('chat', ({ params, payload }) =>
        agentsInbound.chat(params.agent, payload.call).pipe(
          Effect.catchTags({
            ...lookup,
            MultiplexerRejectedError: problems.herdrRejected,
            InvalidInputError: problems.invalidInput,
            QuestionNotWaitingError: problems.questionNotWaiting,
          }),
        ),
      )
      .handle('seen', ({ params }) =>
        agentsInbound.markSeen(params.agent).pipe(Effect.catchTags(lookup)),
      )
      .handle('close', ({ params, payload }) =>
        agentsInbound.close(params.agent, payload.force ?? false).pipe(
          Effect.catchTags({
            ...lookup,
            NotAWorktreeError: problems.notAWorktree,
            WorktreeHasChangesError: problems.worktreeHasChanges,
            RepositoryGitError: problems.planetGitFailed,
            MultiplexerRejectedError: problems.worktreeNotRemoved,
          }),
        ),
      );
  }),
);
