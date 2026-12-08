import { currentIssueOf, issuePageOf } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import type { CurrentWorkDto, CurrentWorkIssueDto } from '../dto/current-work.dto.js';
import { ForgeOutbound } from '../ports/forge.outbound.port.js';
import { MissionsOutbound } from '../ports/missions.outbound.port.js';
import { makeLoadAgents } from './agents.js';
import { makeIssuePlanet } from './issue-planet.js';
import { makePullRequests } from './pull-requests.use-case.js';
import { makeWorktreeOf } from './worktree-of.js';

// An agent's current work (spec 068): the issue of its mission, else of its branch name, and the
// pull requests attached to its conversation. Every forge read goes through the forge port, so it
// works on each forge of spec 067.

export const makeCurrentWork = Effect.gen(function* () {
  const { find: findAgent } = yield* makeLoadAgents;
  const missionsOutbound = yield* MissionsOutbound;
  const forgeOutbound = yield* ForgeOutbound;
  const issuePlanet = yield* makeIssuePlanet;
  const worktreeOf = yield* makeWorktreeOf;
  const { list } = yield* makePullRequests;

  /** The issue of the branch's number on the planet's forge; no title when it cannot be read. */
  const branchIssue = Effect.fnUntraced(function* (planet: string, number: number) {
    const { repository } = yield* issuePlanet(planet);
    if (Option.isNone(repository)) return undefined;
    const { forge, url } = repository.value;
    const untitled: CurrentWorkIssueDto = {
      number,
      url: issuePageOf(forge, url, number),
      source: 'branch',
    };
    return yield* forgeOutbound.issue(repository.value, number).pipe(
      Effect.map(
        (issue): CurrentWorkIssueDto => ({ ...untitled, url: issue.url, title: issue.title }),
      ),
      Effect.orElseSucceed(() => untitled),
    );
  });

  const find = Effect.fn('CurrentWork.find')(function* (ref: string) {
    const { agent, workspace } = yield* findAgent(ref);
    const linked = yield* worktreeOf(workspace);
    const current = currentIssueOf(
      (yield* missionsOutbound.load).missions,
      agent,
      linked?.worktree.branch,
    );
    const issue: CurrentWorkIssueDto | undefined =
      current === undefined
        ? undefined
        : current.source === 'mission'
          ? current
          : linked === undefined
            ? undefined
            : yield* branchIssue(linked.planet.name, current.number).pipe(
                Effect.orElseSucceed(() => undefined),
              );
    const pullRequests = yield* list(ref);
    return (
      issue === undefined ? { pullRequests } : { issue, pullRequests }
    ) satisfies CurrentWorkDto;
  });

  return { find };
});
