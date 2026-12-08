import { pausingDeploy, type ForgeRepository, type MissionsFile } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { ForgeOutbound } from '../ports/forge.outbound.port.js';

/**
 * The deploy failure that pauses the planet now (spec 037, issue 162): its latest deploy, failed
 * and not resumed, while its fix issue, when it has one, is still open on Gitea. An issue Gitea
 * cannot read counts as open. A deploy several missions shipped together answers with its lead, as
 * Resume does. The planet's preflight and the missions list both ask this, so they always agree.
 */
export const makePausingMission = Effect.gen(function* () {
  const gitea = yield* ForgeOutbound;
  return Effect.fnUntraced(function* (
    file: MissionsFile,
    planet: string,
    repository?: ForgeRepository,
  ) {
    const failed = pausingDeploy(file, planet);
    if (failed === undefined) return undefined;
    const latest = file.missions.find((mission) => mission.id === failed.deployWith) ?? failed;
    if (latest.fixIssue !== undefined) {
      const issue = yield* gitea
        .issue(repository ?? latest.repository, latest.fixIssue)
        .pipe(Effect.option);
      if (Option.isSome(issue) && issue.value.state !== 'open') return undefined;
    }
    return latest;
  });
});
