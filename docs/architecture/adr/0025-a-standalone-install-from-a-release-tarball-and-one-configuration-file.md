# ADR 0025 — A standalone install from a release tarball and one configuration file

- **Status:** Accepted (amended by [ADR 0028](0028-settings-live-in-the-settings-folder-with-encrypted-secrets.md) and [ADR 0029](0029-local-access-with-a-login-link-next-to-tailscale.md) and [ADR 0031](0031-each-planets-forge-comes-from-its-origin-and-is-reached-through-its-cli.md))
- **Date:** 2026-12-03
- **Related:** ADR 0015; ADR 0020 (amended); ADR 0022; ADR 0024; spec 044
  (`pocket-comms/044-standalone-install` in the flight archive);
  [the vision](../../mission-control.md#next-a-cockpit-any-machine-can-run)
- **Approved by:** the owner's grilling of 2026-12-03 (issue #176, flight rules, section 2)

> **Amendment (2026-12-07, spec 060).** `install` and `upgrade` also connect the agents: Claude
> Code through a local plugin marketplace in the release (`claude-plugin/`, read live through
> `current`), Pi through the link of its extension; hand-made hook entries for the Claude hook are
> removed. `--no-agent-hooks` skips it, and `uninstall` removes it.

> **Amendment (2026-12-07, ADR 0028 and ADR 0029, spec 058).** The configuration file is gone:
> the settings live in the settings folder, set in the app, with encrypted secrets (ADR 0028).
> `comms.env` is read only once, by the one-time import. `pocket-comms install` writes the port and
> the allowed login into the settings folder. Tailscale is optional: the login link and the local
> access token let in the machine itself (ADR 0029), so `COMMS_ALLOWED_LOGIN` is no longer
> required.

> **Amendment (2026-12-08, ADR 0031, spec 067).** An instance has no Gitea URL any more: each
> planet's forge comes from its `origin`, and the machine needs the forge CLIs of its planets,
> logged in (`tea login add`, `gh auth login`, `glab auth login`). The release tarball is still
> attached to the home server's Gitea release.

## TL;DR

Pocket Comms installs on any macOS or Linux machine from one **release tarball** and one
**configuration file**. The tarball holds the built server, the built web app and their production
dependencies; a release workflow attaches it to each `comms-v*` release on Gitea. The tarball's
`pocket-comms` command installs it as a launchd or systemd user service, runs the logbook's
migrations on install and upgrade, and rolls an upgrade back when the new server does not answer.
An **instance** without a Gitea URL has no forge, and the code keeps no pocket default for the
Gitea URL or the allowed login.

## Context

The owner wants a second, separate instance on another machine, for projects on GitHub that use
other tools; instances share nothing. Today pocket-cloud builds Pocket Comms from source with pnpm
and the private package registry of the home server's Gitea, which another machine cannot reach.
Every setting is an environment variable that pocket-cloud writes into a launchd agent. The code
defaults the Gitea URL to `http://localhost:3000` and the allowed login to `smotastic@`.

## Decision

- **The release tarball** `pocket-comms-<version>.tar.gz` holds the server's `dist`, the built web
  app (`web/`), the skills, the mission settings, the production `node_modules` (made with
  `pnpm deploy --legacy --prod`), `bin/pocket-comms`, `comms.env.example` and `VERSION`. It needs no
  registry and no build on the target. One file serves macOS and Linux; Node.js 26+ is a
  prerequisite, not part of the tarball.
- **Prerequisites:** Node.js 26+, git, the multiplexer (hc or Herdr), PostgreSQL and Tailscale.
  `tailscale serve` stays the only way in: the server still trusts only the
  `Tailscale-User-Login` header on `127.0.0.1`.
- **One configuration file** of `KEY=value` lines with today's setting names,
  `~/.config/pocket-comms/comms.env` by default or the file `COMMS_CONFIG` names. The server, the
  migration step and the command read it; a setting in the process environment wins, so an install
  that sets everything in its service, such as the home server's, needs no file.
- **No pocket defaults.** `COMMS_ALLOWED_LOGIN` is required. Without `COMMS_GITEA_URL` the instance
  has no forge: no origin is on the app's Gitea, so every planet is on an unsupported forge
  (ADR 0022) and stays at manual; Gitea's features answer as without a token. The other defaults
  stay.
- **The `pocket-comms` command** (`install`, `upgrade <tarball>`, `status`, `uninstall`) keeps
  releases in `~/.local/share/pocket-comms/releases/<version>` with a `current` link, writes a
  launchd agent on macOS or a systemd user unit on Linux, links the skills, and waits for the
  server's `403`. It never writes the configuration file, Tailscale's settings or the database.
- **Migrations** run on `install` and `upgrade`, before the switch; never on a service start. A
  failed migration leaves the running release as it is.
- **The release workflow** (`.github/workflows/release.yml`) runs on each `comms-v*` tag, builds the
  tarball and attaches it to the tag's Gitea release, replacing a file of the same name. This
  amends ADR 0020, under which comms had no release workflow. The planet profile does not name it,
  so a mission's deploy on the home server does not wait for it.

## Consequences

- Pocket Comms runs on a machine outside the pocket stack with one download and one file.
- The home server must set `COMMS_GITEA_URL` itself before the first release without the default.
- pocket-cloud's install becomes one way of running this install once it switches to the tarball
  (a follow-up in pocket-cloud); until then it still builds from source.
- The tarball is large while `@smotastic/pocket-push` lists test tools as dependencies (a
  follow-up in pocket-factory).
- The Claude hook and the Pi extension read `COMMS_STATE_DIR` from the agents' environment, not the
  file; an instance that moves the state folder exports it to the agents too.

## Alternatives considered

- **Node.js inside the tarball:** no prerequisite, but one build per operating system and CPU.
- **Building from source on the target:** needs pnpm and the private registry.
- **A JSON or TOML configuration file:** a second name for every setting, and pocket-cloud could
  not write it from its `.env`.
- **A `COMMS_FORGE=gitea|none` setting:** no risk to the home server, but the pocket defaults stay
  in the code.
- **Mission Control uploads the tarball after it cuts the tag:** generic for every planet, but a
  larger change to missions.
- **Migrations on every start:** simpler, but a restart could change the schema.
