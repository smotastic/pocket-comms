# Plan 040 — pocket-comms: deploy after a failed master CI

- **Spec:** [spec.md](./spec.md)
- **Status:** `Done` — grilling of 2026-11-30, verified; built in this pull request

## 1. Affected projects

| Path                                                                    | Change                                                                                                                                                                                                                                                                                      | Tags                                  |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `packages/comms/domain/src/mission.ts`                                  | `Mission` gains the optional `ciRun` (a URL).                                                                                                                                                                                                                                               | `scope:comms`, `layer:domain`         |
| `packages/comms/application/src/ports/gitea.outbound.port.ts`           | `commitStatus` answers a `CommitStatus`: the combined `state` and, when one failed, the optional `failedRun` link.                                                                                                                                                                          | `scope:comms`, `layer:application`    |
| `packages/comms/application/src/use-cases/missions.use-case.ts`         | The `ci` phase of a releasing mission: a failed or unfinished master CI ends a mission's release in `awaiting-deploy` (not `not-deployed`); `ciRun` is kept on the mission there and on an owner's Deploy that waits again; a Deploy that queues the mission clears it; the DTO carries it. | `scope:comms`, `layer:application`    |
| `packages/comms/application/src/dto/mission.dto.ts`, `testing/fakes.ts` | `ciRun` in the DTO; the fake Gitea answers a `CommitStatus`.                                                                                                                                                                                                                                | `scope:comms`, `layer:application`    |
| `packages/comms/infrastructure/src/gitea/http.ts`                       | Decode `statuses[]` of the combined status; the first failing (`failure` or `error`) status's non-empty `target_url` is the `failedRun`.                                                                                                                                                    | `scope:comms`, `layer:infrastructure` |
| `packages/comms/infrastructure/src/missions/file-store.ts`              | The missions file keeps the optional `ciRun`.                                                                                                                                                                                                                                               | `scope:comms`, `layer:infrastructure` |
| `packages/comms/contract/src/comms-api.ts`                              | The mission schema gains the optional `ciRun`.                                                                                                                                                                                                                                              | `scope:contracts`                     |
| `apps/comms-web/src/MissionControl.tsx`                                 | The mission sheet's links gain "Master CI run" when `ciRun` is there.                                                                                                                                                                                                                       | `scope:comms`, `type:web`             |
| `specs/037-.../spec.md`                                                 | Requirement 17 points to spec 040.                                                                                                                                                                                                                                                          | —                                     |

The waiting itself needs no new rule: `planetWaitsForOwner` already makes a later merge wait and
ship with any `awaiting-deploy` mission (requirement 4), and the owner's Deploy already plans from
the head of the default branch and waits for its master CI (requirement 5).

## 2. Contract changes

`GET /api/v1/missions` gains the optional field `ciRun` (a string, the link to the failed master
CI run) on a mission. Additive and compatible; the OpenAPI diff sees a new optional response
property, which is not breaking.

## 3. Migrations

None. The missions file is a JSON file; the new field is optional and old files decode as before.

## 4. Test strategy

- Unit (application, `missions.use-case.spec.ts`, with the fake Gitea): master CI red after a
  merge → `awaiting-deploy` with "master CI failed on <commit>.", the run link, no fix issue and
  a passing last-deploy check; master CI pending beyond 60 minutes → `awaiting-deploy` with its reason; a later
  merge then waits too and one Deploy ships both; a Deploy queues it without the link and, with a
  green head, tags and deploys; an owner's Deploy with red CI waits again with the link. The
  existing spec 037 tests that expected `not-deployed` change to `awaiting-deploy`.
- Infrastructure (`http.spec.ts`): the combined status with a failing status's `target_url`
  answers it as `failedRun`; without one, none.
- File store: a mission with `ciRun` round-trips.
- Web (`mission-control.spec.tsx`): a mission with `ciRun` shows a "Master CI run" link to it.
- Boundaries: dependency-cruiser and the Nx tags; no new imports across layers.

## 5. Risks

- Gitea's per-status field is `status` in its API (with `state` in older answers); both are
  decoded, null included.
- Gitea Actions links a status's run relative to Gitea (`/owner/app/actions/runs/1689/jobs/4917`,
  seen on run 1689); the adapter resolves it against `COMMS_GITEA_URL`, the address the issue
  links use too.
