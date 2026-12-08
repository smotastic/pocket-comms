import type { Workspace } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import { RepositoriesOutbound } from '../ports/repositories.outbound.port.js';

/**
 * The linked worktree that holds a Herdr workspace's checkout, and its planet; none for a
 * planet's primary checkout or a folder of no planet. Worktrees come only from git's list of a
 * registered planet, never from a path of a request.
 */
export const makeWorktreeOf = Effect.gen(function* () {
  const planetsOutbound = yield* RepositoriesOutbound;

  return Effect.fnUntraced(function* (workspace: Workspace | undefined) {
    if (workspace?.checkout === undefined || workspace.root === undefined) return undefined;
    const planet = (yield* planetsOutbound.list).find((each) => each.path === workspace.root);
    if (planet === undefined) return undefined;
    // git lists the primary checkout first; only the linked worktrees after it count.
    const linked = (yield* planetsOutbound.worktrees(planet).pipe(Effect.orElseSucceed(() => [])))
      .slice(1)
      .find((worktree) => worktree.path === workspace.checkout);
    return linked === undefined ? undefined : { planet, worktree: linked };
  });
});
