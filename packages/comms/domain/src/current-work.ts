import type { Forge } from './forge.js';
import { issueNumberOf } from './issue.js';
import type { Mission } from './mission.js';

// The current work of an agent (spec 068): its issue and its attached pull requests. This module
// finds the issue; reading it and the pull requests from the forge is the application's.

/** Where an agent's issue came from: the mission it carries out, or its branch name. */
export type IssueSource = 'mission' | 'branch';

/** An agent's issue: a mission's, as the mission keeps it, or only the number of its branch. */
export type CurrentIssue =
  | {
      readonly source: 'mission';
      readonly number: number;
      readonly title: string;
      readonly url: string;
    }
  | { readonly source: 'branch'; readonly number: number };

/**
 * The issue of the newest mission the agent carries out, by its name or its conversation's session;
 * else the number its branch carries in the shape `<type>/<number>-<description>`; else none.
 */
export const currentIssueOf = (
  missions: ReadonlyArray<Mission>,
  agent: { readonly name: string | undefined; readonly session: string | undefined },
  branch: string | undefined,
): CurrentIssue | undefined => {
  const own = missions.filter(
    (mission) =>
      (agent.name !== undefined && mission.agent === agent.name) ||
      (agent.session !== undefined && mission.session === agent.session),
  );
  const newest = own.reduce<Mission | undefined>(
    (found, mission) => (found === undefined || mission.sentAt > found.sentAt ? mission : found),
    undefined,
  );
  if (newest !== undefined) {
    const { number, title, url } = newest.issue;
    return { source: 'mission', number, title, url };
  }
  const number = branch === undefined ? undefined : issueNumberOf(branch);
  return number === undefined ? undefined : { source: 'branch', number };
};

/** The page of issue `number` of the repository at `repositoryUrl` on its forge. */
export const issuePageOf = (forge: Forge, repositoryUrl: string, number: number): string =>
  `${repositoryUrl.replace(/\/+$/u, '')}/${forge === 'gitlab' ? '-/issues' : 'issues'}/${number}`;
