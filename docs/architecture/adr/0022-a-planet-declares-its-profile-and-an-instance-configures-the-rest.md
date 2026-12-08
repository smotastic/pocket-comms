# ADR 0022 — A planet declares its profile, and an instance configures the rest

- **Status:** Accepted (amended by [ADR 0031](0031-each-planets-forge-comes-from-its-origin-and-is-reached-through-its-cli.md))
- **Date:** 2026-12-03
- **Related:** ADR 0016; ADR 0018 (amended); ADR 0020 (amended); spec 041;
  [the vision](../../mission-control.md#next-a-cockpit-any-machine-can-run)
- **Approved by:** the owner's grilling of 2026-12-03 (issue #173, flight rules, section 2)

> **Amendment (2026-12-08, ADR 0031, spec 067).** Pocket Comms supports each planet's forge, not
> only the app's Gitea: Gitea, GitHub and GitLab, found from the planet's `origin` and reached
> through `tea`, `gh` or `glab`. An unsupported forge is now a host that no CLI on the machine has a
> login for; the rules for it below stay. The instance no longer configures Gitea or its tokens,
> and the GitHub adapter this ADR expected exists.

## TL;DR

A planet says how it is checked and deployed in its **planet profile**, the `json mission-control`
block of its `AGENTS.md`: a `verify` command, an optional `conventions` command and an optional
`deploy` recipe. Nothing in the code names a pocket repository; what differs between machines is
the instance's configuration. A planet on a forge Pocket Comms does not support stays at manual.

## Context

Pocket Comms must run outside the pocket stack: the owner installs a separate, standalone instance
on another machine for projects on GitHub that use other tools. Until now preflight passed a
planet only when its `package.json` had a `verify` script (ADR 0018), the flight skills named
`pnpm verify:local` and `pnpm validate:conventions`, a release's `app` silently meant
pocket-cloud's `deploy.sh` (ADR 0020), and the seed's exclusions and seeded deploy apps named
pocket repositories in the domain code.

## Decision

- **What a planet declares.** The planet profile is the `json mission-control` block. Besides
  `releases` (now optional) and `migrations` it names:
  - `verify` — the planet's local checks, the shell command an agent runs before it ships. Required
    for go; preflight's `verify-command` check passes when it is declared and reads nothing else.
    CI stays the referee; Pocket Comms never runs it.
  - `conventions` — optional; a command that takes `--branch <name>`, `--commit -` (the subject on
    stdin) or `--title <title>`. `flight-ship` runs it when declared and skips it otherwise.
  - `deploy` — optional; the deploy recipe by name. Only `pocket-cloud` is known. A planet deploys
    only when it names that recipe and the other deploy checks pass (amends ADR 0020).
- **What an instance configures.** Everything that names this machine's surroundings is a setting
  of the server, not code: the multiplexer, the projects root, Gitea and its tokens, the deploy
  script, and now the repositories the one-time seed leaves out (`COMMS_SEED_EXCLUDE`, empty by
  default). The seeded deploy apps are dropped: a new instance's planets start with no allowed app
  until the owner allows one.
- **What an unsupported forge means.** The forge is where a planet's issues, pull requests and CI
  live; Pocket Comms supports the app's Gitea only. A planet whose origin is elsewhere:
  - **manual** — registers by hand and works as any planet: task starts, agents, conversations.
    Preflight's `forge` check says the forge is not supported, and the other checks are not run.
  - **missions** and **autopilot** — refused when the owner chooses them, since they need issues,
    pull requests, CI and a bot on the forge. A level stored before the origin moved stays stored
    and is lowered to manual by no-go, as on every no-go planet.

## Consequences

- A planet that names no `verify` is no-go: every pocket planet except pocket-comms needs a
  one-line hop before its missions run again, and the planets that deploy also need
  `"deploy": "pocket-cloud"`.
- The flight skills work on any toolchain the profile names; a planet without a profile makes the
  agent ask the owner which checks to run.
- pocket-cloud's install sets `COMMS_SEED_EXCLUDE=pocket-cloud,pocket-mission` for a new home
  server; the running one seeded long ago and is not affected.
- A GitHub adapter (later) turns the unsupported forge into a supported one without changing the
  profile.

## Alternatives considered

- **Fall back to `package.json`'s `verify` script while the profile names none:** keeps the pocket
  planets go without a hop, but leaves a node assumption in the code as a special case.
- **Two verify commands, the full one and the local one:** CI already runs the full one; preflight
  and the agent need only the local one.
- **A deploy implied by a release's `app`:** hides which recipe deploys, and no second recipe
  could be added later without guessing.
- **Seeding deploy apps from a setting:** the only instance that needed them seeded them already.
- **Allowing missions on an unsupported forge, held at manual by no-go:** the owner preferred a
  clear refusal.
