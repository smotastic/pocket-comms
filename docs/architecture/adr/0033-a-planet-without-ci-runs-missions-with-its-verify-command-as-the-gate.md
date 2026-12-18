# ADR 0033 — A planet without CI runs missions with its verify command as the gate

- **Status:** Accepted
- **Date:** 2026-12-18
- **Related:** ADR 0018; ADR 0022; spec 072 (`pocket-comms/072-mission-model-and-planets-without-ci`
  in the flight archive)
- **Approved by:** the owner's grilling of 2026-12-18 (flight rules, section 2)

## TL;DR

A planet may say in its profile that it has no CI: `"ci": "none"` in the `json mission-control`
block of its AGENTS.md. Preflight then passes its two CI checks, and a mission's agent merges only
once the planet's verify command passes on its branch. Such a planet may name no releases. This is
the one exception to the flight rule "CI is the referee".

## Context

Preflight is go only when the planet has a CI workflow and its newest run on the default branch
succeeded (ADR 0018). pocket-cloud has no CI: it holds the home server's stacks and scripts, and a
runner of its own would add a service for little gain. So it can never run missions, though its
changes are small and its scripts can be checked locally. The flight rules say CI is the referee,
and an accepted deviation must be written in an ADR (flight rules, section 4).

## Options

| Criterion                        | Profile field `"ci": "none"` | Owner switch in the app | Automatic when no workflow |
| -------------------------------- | ---------------------------- | ----------------------- | -------------------------- |
| The decision is reviewed as code | ✅ yes, in the planet        | ❌ no                   | ❌ no                      |
| A lost workflow is noticed       | ✅ yes, preflight fails      | ✅ yes                  | ❌ no, it passes silently  |
| Fits the profile of ADR 0022     | ✅ yes                       | ❌ no, instance setting | ❌ no                      |

## Decision

1. The profile's `ci` is `none` or absent. Any other value makes the profile invalid.
2. With `"ci": "none"`, the preflight checks `ci-workflow` and `ci-green` pass with the reason
   "The profile says the planet has no CI." The `verify-command` check stays required.
3. A planet without CI may name no releases: releases are built by CI workflows, and a mission's
   deploy waits for master's CI. Such a profile fails `ci-workflow` with "A planet without CI
   cannot name releases."
4. A mission's first prompt on such a planet names its verify command as the gate: the agent runs
   it on its branch and merges only once it passes. A failing verify gets three attempts to fix,
   then the agent asks the owner, as a red CI does. The `comms-mission`, `flight-ship` and
   `flight-rules` skills say the same.

## Consequences

- pocket-cloud can run missions once its profile says it has no CI and names a verify command.
- The gate of such a planet runs on the agent's machine, not on a runner: its result is the
  agent's word, kept honest by the flight rules and the owner's review of the pull request.
- A planet that later gets CI removes `"ci": "none"`, and its CI checks apply again.
