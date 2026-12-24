import {
  hasInProgressLabel,
  issueTask,
  parseAdditionalInformation,
} from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Result from 'effect/Result';
import type { ImplementIssueInput, IssueTaskCreatedDto } from '../dto/issue.dto.js';
import {
  IssueClosedError,
  IssueNotFoundError,
  NoForgeError,
  type ForgeNotReachableError,
  type ForgeUnavailableError,
} from '../errors.js';
import { ForgeOutbound } from '../ports/forge.outbound.port.js';
import { makeCreateTask } from './create-task.use-case.js';
import { makeIssuePlanet } from './issue-planet.js';

/**
 * Implements an issue (spec 006): reads it from Gitea again and creates the spec 005 task with a
 * Claude agent and the issue, with the owner's additional information (spec 021), as its first
 * prompt, so every rule of the New task flow holds. Then it marks the issue in progress
 * (spec 015); a failed mark leaves the task started and says why.
 */
const markReason = (
  error: ForgeNotReachableError | ForgeUnavailableError | IssueNotFoundError,
): string => {
  switch (error._tag) {
    case 'ForgeUnavailableError':
      return error.reason;
    case 'ForgeNotReachableError':
      return error.reason ?? 'The forge cannot be reached.';
    case 'IssueNotFoundError':
      return 'The forge no longer has the issue.';
  }
};

export const makeImplementIssue = Effect.gen(function* () {
  const forgeOutbound = yield* ForgeOutbound;
  const issuePlanet = yield* makeIssuePlanet;
  const { create } = yield* makeCreateTask;

  const implement = Effect.fn('Issues.implement')(function* (input: ImplementIssueInput) {
    const additionalInformation = parseAdditionalInformation(input.additionalInformation);
    if (Result.isFailure(additionalInformation)) return yield* additionalInformation.failure;
    const { planet, repository, noForge } = yield* issuePlanet(input.planet);
    if (Option.isNone(repository)) {
      return yield* new NoForgeError({ planet: planet.name, reason: noForge });
    }
    const issue = yield* forgeOutbound.issue(repository.value, input.number);
    if (issue.pull) return yield* new IssueNotFoundError({ number: input.number });
    if (issue.state !== 'open') return yield* new IssueClosedError({ number: input.number });
    const created = yield* create(
      {
        planet: planet.name,
        task: issueTask(issue, additionalInformation.success),
        branch: input.branch,
        agent: 'claude',
        model: input.model,
      },
      issue.number,
    );
    if (hasInProgressLabel(issue)) return { ...created, markNote: undefined };
    const markNote = yield* forgeOutbound.markInProgress(repository.value, issue.number).pipe(
      Effect.as(undefined),
      Effect.catch((error) =>
        Effect.succeed(`#${issue.number} was not marked in progress: ${markReason(error)}`),
      ),
    );
    return { ...created, markNote } satisfies IssueTaskCreatedDto;
  });

  return { implement };
});
