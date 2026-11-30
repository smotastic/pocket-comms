# Spec 040 — pocket-comms: deploy after a failed master CI

- **Status:** `Done` — grilling of 2026-11-30, verified; built in this pull request
- **Grilling:** confirmed by the owner on 2026-11-30 (issue #165)
- **Changes:** [spec 037](../037-comms-harden-autonomous-deploy/spec.md) (requirement 17)

## 1. Problem / intent (WHY)

After a mission's merge, Mission Control waits for the CI of the default branch before it
releases (spec 037). When that run fails, the mission ends **merged, not deployed**, which is
final: Mission Control offers no Deploy for it, and the change stays untagged until a later
mission's merge releases it along with its own. A flaky test on master is enough: mission #116
(pull request #164) merged with green pull request CI, master CI run 1689 then failed only on a
flaky error, and the Vesper mark was not deployed.

This feature lets the owner deploy such a mission: it waits for the owner's Deploy with why and a
link to the failed run, and the owner re-runs or fixes master CI and presses Deploy. Mission
Control still never releases from a red default branch and never re-runs CI on its own, which
would hide flaky tests.

## 2. Scope

- **In scope:** a releasing mission whose master CI fails or does not finish within 60 minutes
  waiting for the owner's Deploy; the link to the failed master CI run on the mission card.
- **Out of scope:** re-running CI from comms; missions that already ended **merged, not
  deployed**; pausing a planet; how releases are planned or tags computed.

## 3. Requirements (WHAT)

1. When the master CI of the commit a mission releases fails, the mission is **merged, waiting
   for you to deploy** with "master CI failed on <commit>." instead of **merged, not deployed**.
2. When that CI does not finish within 60 minutes, the mission is **merged, waiting for you to
   deploy** with "master CI did not finish within 60 minutes."
3. Neither opens a fix issue, pauses the planet, or re-runs CI.
4. A later merge of the same planet ships with the waiting mission, as with every other mission
   waiting for the owner's Deploy (spec 036, requirement 15).
5. The owner's Deploy of such a mission works as every owner's Deploy (spec 037, requirements 10
   and 11): it plans from the head of the default branch and waits for that commit's master CI
   before it pushes any tag; a failed or unfinished run makes the missions wait for the owner
   again, with the reason.
6. When master CI failed with a run comms can link to, the mission keeps that link, and its card
   in Mission Control offers to open the master CI run. This holds both after a mission's merge
   and after an owner's Deploy that waits again. A mission that waits for another reason, or
   deploys, has no such link.

## 4. Acceptance criteria

- Given a merged mission whose merge commit's master CI fails, then the mission is **merged,
  waiting for you to deploy** with "master CI failed on <commit>.", no fix issue is opened, and
  the planet's last-deploy check still passes.
- Given a merged mission whose master CI still runs after 60 minutes, then the mission is
  **merged, waiting for you to deploy** with "master CI did not finish within 60 minutes."
- Given such a waiting mission and a go planet (master green again), when a later mission of the
  same planet merges, then the later mission waits for the owner's Deploy too, and one Deploy
  ships both.
- Given such a waiting mission and a green master CI on the head of the default branch, when the
  owner taps Deploy, then the tags go on that head and the mission deploys.
- Given such a waiting mission and a red master CI on the head, when the owner taps Deploy, then
  no tag is pushed and the mission waits for the owner again with "Your Deploy could not go on:
  master CI failed on <commit>."
- Given a mission that waits because master CI failed, then its card links to the failed run.

## 5. Notes

- The failed run's link is the `target_url` of a failing status in Gitea's combined status of the
  commit, resolved against Gitea's address (Gitea Actions links it relative); when no failing
  status has one, the mission has no link.
- A mission gains an optional `ciRun`, the link to its failed master CI run, in the missions file
  and in `GET /api/v1/missions`. An optional response field is an additive change.
- While master's newest finished run is red, the planet's preflight check `ci-green` keeps it
  no-go: the owner's Deploy is refused with that reason and the mission keeps waiting (spec 037,
  requirement 10), and a later merge on the no-go planet ends as today. Once a re-run or a fix
  turns master green, Deploy goes on and a later merge ships with the waiting mission.
- Missions that already ended **merged, not deployed** with "master CI failed" stay as they are.
