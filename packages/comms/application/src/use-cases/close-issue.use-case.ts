import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import type { CloseIssueInput } from '../dto/issue.dto.js';
import { IssueNotFoundError, NoForgeError } from '../errors.js';
import { ForgeOutbound } from '../ports/forge.outbound.port.js';
import { makeIssuePlanet } from './issue-planet.js';

/**
 * Closes an issue (spec 010): reads it from Gitea again, so a pull request is never closed, and
 * writes only when it is still open. Closing a closed issue succeeds.
 */
export const makeCloseIssue = Effect.gen(function* () {
  const forgeOutbound = yield* ForgeOutbound;
  const issuePlanet = yield* makeIssuePlanet;

  const close = Effect.fn('Issues.close')(function* (input: CloseIssueInput) {
    const { planet, repository, noForge } = yield* issuePlanet(input.planet);
    if (Option.isNone(repository)) {
      return yield* new NoForgeError({ planet: planet.name, reason: noForge });
    }
    const issue = yield* forgeOutbound.issue(repository.value, input.number);
    if (issue.pull) return yield* new IssueNotFoundError({ number: input.number });
    if (issue.state !== 'open') return;
    yield* forgeOutbound.closeIssue(repository.value, input.number);
  });

  return { close };
});
