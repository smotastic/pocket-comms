# Mission Control

Where Pocket Comms goes next: from a cockpit that watches the agents the owner starts to one that
also runs **missions**, issues that agents carry out alone from the brainstorm to production.
Words are in the [glossary](../GLOSSARY.md); the decision on the workflow is
[ADR 0016](architecture/adr/0016-pocket-comms-owns-the-workflow-and-the-flight-rules.md).

## The gap

Today every agent exists because the owner started it, and every feature waits for the owner to
approve its spec and plan. Nearly all of the owner's effort goes into the grilling; the approvals
after it are ceremony. Work should flow: the owner shapes an issue in the brainstorm, sends it on
a mission, and it is grilled if needed, built, merged and deployed without them.

## The shape

- **Pocket Comms stays the product and the repository.** Mission Control is a new bounded
  context in this repository (`packages/mission-control`), composed into `comms-server` for now.
  It starts agents through the comms service's agent start, and `comms-web` is the one cockpit
  for manual agents and missions alike.
- **Flight rules and the process live in Pocket Comms** and reach every agent it starts; each
  planet keeps its engineering rules, specs, ADRs and glossary (ADR 0016).
- Agents start in the planet's worktree, never in a Pocket Comms folder.

## Lanes

A mission's lane is a label on its issue. The label both queues the issue and chooses the lane.

| Lane            | Label                 | Steps                                                                                                    |
| --------------- | --------------------- | -------------------------------------------------------------------------------------------------------- |
| **Full flight** | `mission:full-flight` | grilling → spec → plan → tasks → verify → implement → pull request → CI and code review → merge → deploy |
| **Hop**         | `mission:hop`         | implement → pull request → CI and code review → merge → deploy                                           |

- The grilling happens in the mission agent's conversation, through agent questions, because the
  agent has the code. The owner's confirmation of its summary is the approval.
- The verify step fixes its CRITICAL and HIGH findings at most twice, then asks the owner.
- An agent that needs the owner asks an agent question; Pocket Comms shows it under **Needs you**
  and sends a notification.
- Schema changes, secrets, destructive actions and failed gates always stop for the owner.

The owner sends an issue on a mission with one of two actions, or sets the label in Gitea. The
brainstorm's issue proposals and edit proposals carry a lane picker (none, hop or full flight):
Pi preselects a lane with a one-line reason, and accepting a proposal with a lane sends its
mission.

## Planets and preflight

- A **planet** is a repository registered with Mission Control. Its settings (registration,
  autonomy level, exclusions) are owner settings in the comms state folder; there is no database.
  Folders that are not planets fall under **Other**. pocket-cloud is never a planet.
- **Preflight** is a checklist computed from facts, never an agent's judgement, with the result
  **go** or **no-go**: Gitea reachable with the mission identity, an `AGENTS.md`, a CI gate on
  the default branch and that branch green, the verify command known and passing, not excluded,
  dev ports isolatable when missions run side by side. Deploying adds a deploy recipe, a health
  check after the deploy and an automatic rollback.
- The **autonomy level** is the owner's choice per planet, **manual**, **missions** or
  **autopilot**, capped by preflight. Preflight never raises it.

## Missions

- One mission at a time across all planets, until dev ports can be isolated.
- Missions commit, push and comment as a bot user with its own Gitea token; manual task starts
  run as the owner.
- The cockpit shows each mission's state: queued, working, waiting on you, pull request, merged,
  deployed; or held (preflight no-go when its turn came), failed, aborted and lost (its agent gone
  after a restart).
- The owner answers a mission's agent in the cockpit; Gitea keeps the questions as a record.
- The mission log lists the finished missions with their outcome, marking what is new since the
  owner last looked.

## Order

Each step is its own ADR or spec.

1. **The workflow move:** ADR 0016, the pocket-factory constitution amendment, flight rules and
   process skills in Pocket Comms, the verify step. Manual agents gain from it at once. _Done:_
   ADRs 0016 and 0017, pocket-factory ADR 0018.
2. **Planets and preflight:** the registry, the rename from project to planet, the checklist in
   the cockpit. Spec 034, ADR 0018.
3. **Missions to merge:** sending on a mission, from a brainstorm proposal accepted with a lane or
   by **Send on a mission** on an existing issue (next to Implement, with the same lane picker);
   the lane labels, the bot user, the mission queue, the mission's state in the cockpit. Sending
   computes preflight again, without reusing it. The mission log shows what finished overnight;
   a merged mission shows as "merged, not deployed" until step 4. Spec 035, ADR 0019.
4. **Autonomous deploy:** a merged mission's release, cut by the mission bot, and its deploy
   through pocket-cloud's `scripts/deploy.sh` with health check and rollback; the deploy checks
   in preflight; migrations and breaking changes wait for the owner's **Deploy** (spec 036, ADR
   0020). Hardened after the first live deploys: a release waits for master's CI, a planet deploys
   only the apps the owner allows, a deploy that ends without a result is **deploy lost** and one
   whose rollback failed is **down**, and every failure pauses the planet until its fix issue is
   closed or the owner taps **Resume** (spec 037).
5. **Autopilot:** Mission Control chooses issues and their lanes by itself. Inside the owner's
   **Autopilot window** it triages the planets at autopilot once with Pi (read-only tools; the
   mission bot labels hop, full flight or not ready, with the reason), then sends only hops, one
   at a time while the queue is empty, within a budget; failed issues are skipped, two failures in
   a row or Claude's usage limit stop the window, and the owner gets one summary when it closes.
   Full flights wait for the owner's grilling. Spec 038, ADR 0021.

## Next: a cockpit any machine can run

The owner's grilling of 2026-12-03 (the "Starport" idea) settled that no new app is built: its
ideas grow Pocket Comms on top of Mission Control. Pocket Comms keeps its name; of the Starport
words only **Logbook** joins the glossary, since Mission Control, planets with preflight and
Autopilot already name the bridge, the chart and the autopilot. Pocket Comms must also run
outside the pocket stack: the owner installs a separate, standalone instance on another machine
for projects on GitHub that use other tools. Instances share nothing.

Each step is a full flight with its own issue, spec and ADR, in this order.

6. **Planet profile.** A planet declares its verify command, an optional conventions check and
   an optional deploy recipe in the `mission-control` block of its `AGENTS.md`. Preflight and
   the flight skills (`flight-implement`, `flight-ship`) read the profile instead of assuming
   `pnpm verify`, `pnpm verify:local` and `pnpm validate:conventions`. The pocket names in the
   code (the seed's exclusions `pocket-cloud` and `pocket-mission`, the seeded deploy apps) move
   into the instance's configuration. A planet on a forge Pocket Comms does not support, such as
   GitHub, registers at **manual**: task starts, agents, conversations, the logbook and the specs
   repository work; preflight says the forge is not supported, so no missions and no Autopilot.
   ADR: what a planet declares, what an instance configures, and what no forge means for each
   autonomy level. _Done:_ spec 041, ADR 0022; the eight other pocket planets declared their
   profiles on 2026-12-03.
7. **Flight archive.** One repository per instance holds every planet's specs, plans, tasks and
   verify findings, as `<planet>/NNN-slug/`, numbered per planet; it is never a planet, and its
   default branch is never `main` or `master`. ADRs, the glossary, `AGENTS.md` and the
   constitution stay in the planet. A full flight's agent pushes its artifacts to the flight
   archive's default branch after `flight-verify`, with plain git and no pull request, and the
   planet's pull request names the spec. Every planet's `specs/` moves there once, with its
   history, and is then removed from the planet (a destructive step that waits for the owner).
   The instance names it in `COMMS_FLIGHT_ARCHIVE`. ADR: amends ADR 0016 on where flight
   artifacts live. _Done:_ spec 042 (`pocket-comms/042-flight-archive`), ADR 0023; the eight
   other planets removed their `specs/` in a hop each.
8. **Logbook.** A durable, append-only record, kept forever, of what happened: a planet
   registered or unregistered, preflight turning go or no-go (with the failing check), an
   autonomy level changed; every mission state, release, deploy, pause and resume; Autopilot's
   windows, triage verdicts, budget and why it stopped; and manual agents' task starts, status
   changes and the owner's prompts and answers. A background check computes preflight on an
   interval and after every merge and logs each change. The logbook lives in Pocket Comms' first
   PostgreSQL database (effect-sql, ADR 0004), which holds only the logbook; the other owner
   settings stay in the state folder. **Activity** becomes the logbook's agent events of the
   last day and survives a restart; the mission log stays. The phone shows the logbook newest
   first, filtered by planet and kind. ADR: the database, its migration and its deploy, and the
   amendment of ADR 0018's "no background loop". _Done:_ spec 043 (`pocket-comms/043-logbook`),
   ADR 0024; the PostgreSQL on the home server is a pocket-cloud change.
9. **Standalone install.** A release tarball, the server with the built web app, runs as a
   launchd or systemd service next to the multiplexer, git and the worktrees, from one
   configuration file: multiplexer, projects root, forge (Gitea or none), flight archive,
   the logbook's PostgreSQL URL and the seed's exclusions. A PostgreSQL database is a
   prerequisite. pocket-cloud's deploy on the home server becomes one way of running this same
   install. Done when a fresh macOS or Linux machine with hc, git and PostgreSQL runs Pocket
   Comms from the tarball and a GitHub repository that does not use pnpm works there as a manual
   planet whose agents the logbook records. _Done:_ spec 044
   (`pocket-comms/044-standalone-install`), ADR 0025, [the standalone
   install](standalone-install.md); pocket-cloud switching to the tarball is its own change.

The human gates stay as they are: Autopilot sends only hops, full flights wait for the owner's
grilling, and schema changes, secrets, destructive actions and red gates stop for the owner.

## Later

- **A forge port with a GitHub adapter**, first after step 9: issues, pull requests, CI runs and
  the bot's identity on GitHub, so GitHub planets reach missions and Autopilot.
- **More of Pocket Comms inside the Herdr desktop app:** the logbook, the mission queue order,
  preflight and the agents' questions. The first part, the brainstorm and sending issues on
  missions, is done: spec 057 (`pocket-comms/057-comms-in-herdr`), ADR 0027, [Pocket Comms in
  Herdr](herdr.md).
- **Remote machines:** one instance starting agents on other machines that run hc (`--on` over
  SSH). This is not the standalone install, where each machine runs its own instance.
- **Autopilot sending full flights the owner has already grilled**, such as grilled by day and
  built at night.
- The other owner settings (such as `planets.json`) in the database.
- A deploy recipe other than pocket-cloud's `scripts/deploy.sh`; a container image or an npx
  package.

## Not now

Autopilot starting full flights without a grilling, triage during the day, missions side by
side, autonomous deploy before a planet's preflight has a rollback, forges other than Gitea and
GitHub, and agents started outside Pocket Comms. pocket-mission is retired; it remains a reference for
the Claude trust dialog, shared dev ports, usage limits, the bot user and the deny list.
