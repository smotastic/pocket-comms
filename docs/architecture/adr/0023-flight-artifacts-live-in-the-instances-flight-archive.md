# ADR 0023 — Flight artifacts live in the instance's flight archive

- **Status:** Accepted
- **Date:** 2026-12-03
- **Related:** ADR 0016 (amended); ADR 0019; ADR 0022; spec 042 (`pocket-comms/042-flight-archive`
  in the flight archive); [the vision](../../mission-control.md#next-a-cockpit-any-machine-can-run)
- **Approved by:** the owner's grilling of 2026-12-03 (issue #174, flight rules, section 2)

## TL;DR

Every planet's specs, plans, tasks and verify findings move out of the planet into one **flight
archive** per instance: a git repository, never a planet, laid out as `<planet>/NNN-slug/`. Its
place is a setting of the instance. A full flight's agent pushes there with plain git, without a
pull request. ADRs, the glossary, `AGENTS.md` and the constitution stay in the planet.

## Context

ADR 0016 moved the process into Pocket Comms but kept the specs in each planet. That ties every
planet to Pocket Comms' file layout: a GitHub project on a standalone instance would have to carry
a `specs/` folder it does not own, and the owner reads flights in nine places. Spec numbers were
global per planet but clashed between parallel pull requests.

## Decision

- **One flight archive per instance.** A git repository that holds every planet's flight
  artifacts as `<planet>/NNN-slug/{spec,plan,tasks,verify}.md`. `<planet>` is the planet's
  repository name; `NNN` counts per planet. It is never a planet. This instance's is
  `smotastic/flight-archive`.
- **Its default branch is never `main` or `master`** (here `flights`). Mission agents may never
  push to those names (the mission settings, ADR 0019); this keeps that guardrail whole for every
  planet while missions push to the archive.
- **The instance names it.** The setting `COMMS_FLIGHT_ARCHIVE` holds its git URL;
  `GET /api/v1/flight-archive` answers it to agents. With no setting the agent asks the owner;
  it never falls back to the planet.
- **Agents push directly.** The flight skills clone the archive beside the planet's worktree, with
  the worktree's git identity and credentials. After `flight-verify` the agent pushes the four
  files to the default branch, without a pull request; the push claims the number. Ticked tasks
  and the spec's `Done` follow once, right before the merge. The planet's pull request names the
  spec as `<planet>/NNN-slug`.
- **What stays in the planet:** ADRs, the glossary, `AGENTS.md` and the constitution. This amends
  ADR 0016, decision 2 ("Specs, ADRs and the glossary stay in the planet").
- **Migration:** every planet's `specs/` moves to the archive once, with its history; then each
  planet removes its `specs/`. Links in a planet's documents become plain text naming the spec's
  place in the archive.

## Consequences

- A planet carries no process files of Pocket Comms; any repository can be a planet.
- The flight archive is one more repository to keep; flights are read in one place.
- Spec and code of a feature no longer change in one commit: the archive's history and the
  planet's history are joined only by the spec's name in the pull request.
- The skills reach agents with the next deploy; until the owner sets `COMMS_FLIGHT_ARCHIVE` on an
  instance, its agents ask where the artifacts go.

## Alternatives considered

- **Keep specs in each planet (ADR 0016):** ties every planet to Pocket Comms' layout.
- **Pull requests in the flight archive:** a review nobody does; the grilling already approved.
- **Pocket Comms pushes for the agents:** more code, and the server would need a checkout.
- **The URL in the first prompt:** manual task starts, with the owner's own prompt, would miss
  it; the endpoint serves every agent.
- **A default branch named `master`:** would need an exception in the mission settings' deny
  rules, which protect every planet.
