# ADR 0024 — The logbook lives in PostgreSQL

- **Status:** Accepted
- **Date:** 2026-12-03
- **Related:** ADR 0004; ADR 0018 (amended); ADR 0020; spec 043 (`pocket-comms/043-logbook` in the
  flight archive); [the vision](../../mission-control.md#next-a-cockpit-any-machine-can-run)
- **Approved by:** the owner's grilling of 2026-12-03 (issue #175, flight rules, section 2)

## TL;DR

Pocket Comms gets its first database: a PostgreSQL database, reached through `effect/sql` and
`@effect/sql-pg` (ADR 0004), that holds only the **logbook**, an append-only record kept forever.
The database is optional. Its migrations run as a separate step before the server starts. A
background check computes preflight every 5 minutes and after every merge and logs each change,
which amends ADR 0018's "no background loop".

## Context

Pocket Comms keeps its state in JSON files that are rewritten in place: the activity timeline
holds one day, the missions file holds the current state of each mission, and preflight is
computed only while the owner looks. Nothing says later when a planet turned no-go, which states a
mission went through, or what Autopilot decided in a night. A record kept forever grows without
end, and needs paging and filters; a JSON file rewritten on every change does not fit it.

## Decision

- **One database, only the logbook.** PostgreSQL, schema `comms`, one table `comms.logbook`.
  Every other owner setting (`planets.json`, `missions.json`, `autopilot.json`) stays in the
  state folder.
- **Optional.** `COMMS_DATABASE_URL` names the database, as a redacted secret. Without it the
  server starts, the logbook says it is not set up and Activity is empty. A failed write never
  fails the owner's action, a mission or Autopilot: the server logs it and the entry is lost.
- **The logbook observes.** The application wraps the planets, missions and Autopilot stores and
  records what changed between two saves, through pure rules in the domain; the agents' entries
  come from the activity recorder. No use case writes a logbook entry for another use case.
- **Migrations** follow ADR 0004: forward-only, in the infrastructure package, run by
  `dist/migrate.js` before the server starts, with an advisory lock. `AGENTS.md` names the
  migrations folder in its `migrations`, so a release that holds one waits for the owner's
  **Deploy** (ADR 0020).
- **Deploy.** On the home server PostgreSQL runs as a pocket-cloud stack on `127.0.0.1`;
  `install-comms.sh` passes the URL to the server and runs the migration step before the restart.
- **Background preflight.** The server computes preflight for every planet every 5 minutes and
  after every merge, and writes a logbook entry only when go or no-go differs from the planet's
  last preflight entry, so a restart writes no duplicate. This amends ADR 0018, which computed
  preflight only on request.
- **Activity** becomes the logbook's agents entries of the last day; the activity file goes.

## Consequences

- The owner can read what happened, and when, months later, filtered by planet and kind.
- Pocket Comms needs PostgreSQL to keep the logbook: one more container on the home server, and a
  prerequisite of the standalone install.
- Activity survives a restart without a file of its own.
- Gitea is read for every planet every 5 minutes, also while nobody looks.
- The logbook only sees changes between two saves: a state that comes and goes within one save is
  not recorded.

## Alternatives considered

- **A JSON or JSON Lines file in the state folder:** no paging or filters without reading
  everything, and one more file rewritten under load.
- **SQLite:** no new service, but the pocket stack runs PostgreSQL everywhere and ADR 0004 names it.
- **A required database:** one behaviour, but `pnpm dev` and a fresh install would need it first.
- **Migrating at server start:** simpler for one process, but ADR 0004 keeps migrations a step of
  their own.
- **Moving all owner settings into the database now:** a larger change; left for later.
