# Spec 041 — pocket-comms: the planet profile

- **Status:** `Done` — grilling of 2026-12-03, verified; built in this pull request
- **Grilling:** confirmed by the owner on 2026-12-03 (issue #173)
- **Changes:** [spec 034](../034-comms-planets-and-preflight/spec.md) (the verify check),
  [spec 036](../036-comms-autonomous-deploy/spec.md) (the deploy checks),
  [spec 037](../037-comms-harden-autonomous-deploy/spec.md) (the seeded apps)

## 1. Problem / intent (WHY)

Pocket Comms assumes the pocket stack. Preflight passes a planet only when its `package.json` has
a `verify` script; the flight skills tell every agent to run `pnpm verify:local` and
`pnpm validate:conventions`; the seed's exclusions (`pocket-cloud`, `pocket-mission`) and the
seeded deploy apps name pocket repositories in the code; and a release's `app` silently means
pocket-cloud's `deploy.sh`. The owner wants to run a separate, standalone instance on another
machine for projects on GitHub that use other tools (step 6 of
[the roadmap](../../docs/mission-control.md#next-a-cockpit-any-machine-can-run)).

This feature lets a planet say how it is checked and deployed, in its **planet profile**, and
moves the pocket names out of the code. A planet on a forge Pocket Comms does not support stays
at manual: the owner works on it with agents, but Mission Control sends no missions there.

## 2. Scope

- **In scope:** the profile's fields `verify`, `conventions` and `deploy` in the
  `json mission-control` block; preflight's verify and forge checks; a deploy-recipe check; the
  flight skills `flight-implement` and `flight-ship`; the seed's exclusions as a setting; dropping
  the seeded deploy apps; refusing missions and Autopilot on an unsupported forge; pocket-comms'
  own profile; the glossary entry; ADR 0022.
- **Out of scope:** a GitHub forge adapter; deploy recipes other than pocket-cloud's
  `deploy.sh`; the specs repository, the logbook and the standalone install (roadmap steps 7–9);
  changing other planets' `AGENTS.md`; pocket-cloud setting `COMMS_SEED_EXCLUDE`; seeding
  repositories that are not on the app's Gitea.

## 3. Requirements (WHAT)

### The profile

1. A planet's **planet profile** is the `json mission-control` block of its top-level
   `AGENTS.md`. Besides `releases` and `migrations` it may name:
   - `verify`: a non-empty shell command, the planet's local checks the agent runs before it
     ships, such as `pnpm verify:local`;
   - `conventions`: a non-empty shell command that checks a name: it takes `--branch <name>`,
     `--commit -` (the commit subject on stdin) or `--title <title>`, such as
     `pnpm validate:conventions`;
   - `deploy`: the deploy recipe, by name; only `pocket-cloud` (pocket-cloud's `deploy.sh`) is
     known.
2. `releases` becomes optional: a block without it is a profile with no releases. A block that
   names `releases` keeps today's rules for them.
3. A field of the wrong type (not a non-empty string) makes the whole block invalid, with a
   reason that names the field.

### Preflight

4. The check `verify-script` becomes `verify-command`. It passes when the profile names a
   `verify` command, with the reason naming it; it fails when `AGENTS.md` has no usable block or
   the block names none, with that reason. `package.json` is no longer read; there is no
   fallback to its `verify` script.
5. The check `gitea` becomes `forge`. On a planet whose origin is on the app's Gitea it passes as
   today. On any other origin it fails with "<host> is a forge Pocket Comms does not support."
   (the origin's host, or "Its origin is not a repository URL." when there is none to read), and
   every other check says it was not checked. When the app's Gitea cannot be read, the forge check passes (the origin is on it) and every
   other check says it was not checked, with the reason.
6. A new deploy check, `deploy-recipe`, comes first among the deploy checks. It passes when the
   profile names `"deploy": "pocket-cloud"`, or when no release names an app (a planet whose
   releases are published only needs no recipe); it fails when a release names an app and the
   profile names no recipe ("AGENTS.md names no deploy recipe."), or when it names another one ("<name> is not a deploy recipe Pocket Comms knows."). A planet
   deploys only when every deploy check passes, as today; so a release's `app` deploys only with
   the `pocket-cloud` recipe.
7. Go or no-go and the level in effect are computed as today from the renamed checks.

### Unsupported forge

8. A repository whose origin is not on the app's Gitea can be registered as a planet, at manual,
   as today. Task starts, agents and conversations work on it as on every planet.
9. Choosing `missions` or `autopilot` for such a planet is refused with a conflict problem that
   says the forge is not supported; choosing `manual` works. When the forge check fails, the planet
   page offers only manual, besides the stored level when that is another, and says why.
10. A planet whose chosen level was missions or Autopilot before its origin moved off Gitea keeps
    that stored level; preflight's no-go keeps it at manual in effect.

### Instance configuration

11. The repositories the one-time seed leaves out come from the setting `COMMS_SEED_EXCLUDE`, a
    comma-separated list of repository names, empty by default. No repository name stays in the
    seed's code.
12. The seeded deploy apps are dropped: the one-time apps seed marks the registry as seeded and
    allows no app to any planet that has none. A planet already allowed apps keeps them.

### Flight skills

13. `flight-implement` runs the profile's `verify` command after the last task, instead of
    `pnpm verify:local`.
14. `flight-ship` runs the profile's `conventions` command with `--branch`, `--commit -` and
    `--title` before each branch, commit and pull request exists; when the profile names none it
    skips the check. Its deploy section deploys only when the profile names a `deploy` recipe with
    a health check and a rollback.
15. When a planet has no profile, or no `verify` in it, the skills tell the agent to ask the owner
    which checks to run rather than guess.

### pocket-comms and the language

16. pocket-comms' own profile names `"verify": "pnpm verify:local"`,
    `"conventions": "pnpm validate:conventions"` and `"deploy": "pocket-cloud"`, so its preflight
    stays go and its missions still deploy.
17. **Planet profile** joins the glossary.
18. ADR 0022 records what a planet declares, what an instance configures, and what an unsupported
    forge means at each autonomy level; it amends ADR 0018's verify check and ADR 0020's deploy
    condition.

## 4. Acceptance criteria

- Given a planet whose block names `"verify": "pnpm verify:local"`, when preflight is computed,
  then `verify-command` passes naming the command, whatever its `package.json` says.
- Given a planet whose block names releases but no `verify`, when preflight is computed, then
  `verify-command` fails and preflight is no-go.
- Given a block with `"verify": 3`, when it is read, then it is invalid with a reason naming
  `verify`.
- Given a block with no `releases` but a `verify`, when preflight is computed, then
  `verify-command` passes and `release-settings` fails ("names no release").
- Given a planet with releases naming apps, all allowed and ready, and no `deploy`, when preflight
  is computed, then `deploy-recipe` fails and the planet does not deploy.
- Given the same planet with `"deploy": "pocket-cloud"`, then every deploy check passes.
- Given `"deploy": "kamal"`, then `deploy-recipe` fails with "kamal is not a deploy recipe Pocket
  Comms knows."
- Given a planet whose origin is `git@github.com:owner/repo.git`, when preflight is computed, then
  `forge` fails with "github.com is a forge Pocket Comms does not support." and the level in
  effect is manual.
- Given that planet, when the owner chooses missions, then the API answers a conflict and the
  stored level stays; when the owner chooses manual, it is stored.
- Given that planet's page, then the autonomy choice offers only manual and says the forge is not
  supported.
- Given `COMMS_SEED_EXCLUDE=pocket-cloud,pocket-mission` and no registry, when the server starts,
  then neither repository is registered; given no setting, every repository on the app's Gitea is.
- Given a registry whose apps were never seeded, when the apps seed runs, then every planet without
  apps gets none and the registry is marked seeded.
- Given pocket-comms' `AGENTS.md` on master after this change, when its preflight is computed,
  then it is go and it deploys.

## 5. Notes

- Check names travel as strings in the contract (`KNOWN_PREFLIGHT_CHECKS`,
  `KNOWN_DEPLOY_CHECKS`); renaming them changes descriptions, not the schema.
- The new refusal on choose-autonomy is a new response of the contract; the owner accepted it in
  the grilling, so it gets a line in `.pocket-ci/openapi-accepted-changes.txt`.
- The other pocket planets turn no-go until each declares `verify` (and those that deploy,
  `deploy`) in a hop of its own.
