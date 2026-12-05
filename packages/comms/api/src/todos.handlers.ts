import { TodosInbound } from '@pocket-comms/comms-application';
import { CommsApi } from '@pocket-comms/comms-contract';
import type { AlertFiring } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import { HttpApiBuilder } from 'effect/http-api';
import { problems } from './problems.js';

// The alerts and to-dos of the memory core (spec 051).

const readProblems = {
  MemoryCoreNotConfiguredError: problems.memoryCoreNotConfigured,
  MemoryCoreError: problems.memoryCoreUnavailable,
} as const;

const memoryCoreProblems = {
  ...readProblems,
  MemoryCorePushError: problems.memoryCoreNotPushed,
} as const;

const todoProblems = { ...memoryCoreProblems, TodoNotFoundError: problems.todoNotFound } as const;
const readTodoProblems = { ...readProblems, TodoNotFoundError: problems.todoNotFound } as const;

const url = (value: string | undefined) =>
  value === undefined || value.trim() === '' ? undefined : value;

export const alertsHandlers = HttpApiBuilder.group(
  CommsApi,
  'alerts',
  Effect.fn(function* (handlers) {
    const todosInbound = yield* TodosInbound;

    return handlers.handle('receive', ({ payload }) =>
      todosInbound
        .receive(
          payload.alerts.map(
            (alert): AlertFiring => ({
              status: alert.status,
              fingerprint: alert.fingerprint,
              startsAt: alert.startsAt,
              endsAt: alert.status === 'resolved' ? url(alert.endsAt) : undefined,
              labels: alert.labels,
              annotations: alert.annotations ?? {},
              generatorURL: url(alert.generatorURL),
              dashboardURL: url(alert.dashboardURL),
              panelURL: url(alert.panelURL),
            }),
          ),
        )
        .pipe(Effect.catchTags(memoryCoreProblems)),
    );
  }),
);

export const todosHandlers = HttpApiBuilder.group(
  CommsApi,
  'todos',
  Effect.fn(function* (handlers) {
    const todosInbound = yield* TodosInbound;

    return handlers
      .handle('list', () => todosInbound.list.pipe(Effect.catchTags(readProblems)))
      .handle('read', ({ params }) =>
        todosInbound.read(params.id).pipe(Effect.catchTags(readTodoProblems)),
      )
      .handle('done', ({ params }) =>
        todosInbound.done(params.id).pipe(Effect.catchTags(todoProblems)),
      )
      .handle('investigate', ({ params, payload }) =>
        todosInbound
          .investigate({ id: params.id, agent: payload.agent.kind, model: payload.agent.model })
          .pipe(
            Effect.catchTags({
              ...readTodoProblems,
              InvestigationExistsError: problems.investigationExists,
              InvalidInputError: problems.invalidInput,
              BranchExistsError: problems.branchExists,
              RepositoryGitError: problems.planetGitFailed,
              MultiplexerUnavailableError: problems.herdrUnavailable,
              MultiplexerRejectedError: problems.worktreeRefused,
            }),
          ),
      )
      .handle('diagnose', ({ params, payload }) =>
        todosInbound.diagnose(params.id, payload.text).pipe(Effect.catchTags(todoProblems)),
      );
  }),
);
