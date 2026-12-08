# ADR 0028 — Settings live in the settings folder, with encrypted secrets

- **Status:** Accepted (amended by [ADR 0031](0031-each-planets-forge-comes-from-its-origin-and-is-reached-through-its-cli.md))
- **Date:** 2026-12-07
- **Related:** ADR 0024; ADR 0025 (amended); ADR 0026 (amended); ADR 0029; spec 058
  (`pocket-comms/058-settings-in-the-app` in the flight archive)
- **Approved by:** the owner's grilling of 2026-12-07 (flight rules, section 2)

> **Amendment (2026-12-08, ADR 0031, spec 067).** The settings `giteaUrl`, `giteaToken`,
> `giteaHosts` and `missionBotToken` are removed. The mission bot has one sealed token per forge
> host in `secrets.json` (`missionBotToken@<host>`); the first start moves the old token to the
> host of the old `giteaUrl`, once.

## TL;DR

An instance keeps its settings in the **settings folder** (`~/.config/pocket-comms`), not in the
environment or a configuration file. The owner sets every setting in the app. Each secret is
encrypted with AES-256-GCM and the **settings key**, a file in the same folder.

## Context

Every setting was an environment variable: pocket-cloud wrote them from its `.env` into a launchd
agent, and a standalone install read them from `comms.env` (ADR 0025). Secrets were plain text in
both, and a change needed a file edit and a restart. The owner wants to install Pocket Comms on
other machines from the release tarball with no `.env`, and to set everything in the app.

## Options

| Criterion                     | PostgreSQL table       | Files in a settings folder | SQLite file          |
| ----------------------------- | ---------------------- | -------------------------- | -------------------- |
| Works without the logbook     | ❌ PostgreSQL required | ✅                         | ✅                   |
| Holds the database URL itself | ❌ needs it to connect | ✅                         | ✅                   |
| New technology                | ✅ none                | ✅ none                    | ⚠️ a second database |

## Decision

We will keep the settings in files of the settings folder: `~/.config/pocket-comms`, or the folder
`COMMS_SETTINGS_DIR` names, mode `0700`, each file mode `0600`.

- `settings.json` holds the plain settings; `secrets.json` holds each secret encrypted with
  AES-256-GCM (a random IV per value) under `settings.key`, 32 random bytes made at the first
  start. `memory-core.json` moves here from the state folder, its token encrypted the same way.
- The data (images, push keys, missions, planets, the brainstorm) stays in the state folder
  (`~/.pocket-comms`), so the agents' hooks do not change.
- Only the folder locations, `COMMS_WEB_DIST`, `COMMS_DEPLOY_SCRIPT`, `COMMS_SERVICE` and
  `OTEL_EXPORTER_OTLP_*` stay in the environment.
- When the settings folder has no `settings.json`, the server, `pocket-comms install` and
  `upgrade`, and `dist/migrate.js` copy every setting once from the environment, else from
  `comms.env`. After that the environment is not read for them.
- The API never answers a secret: it says only `set`, `not set` or `unreadable`. A secret that
  does not decrypt counts as not set; a lost key is replaced, and the owner types the secrets
  again.
- Most settings apply at once: the server rebuilds the adapters of the changed group. The port,
  the database URL, the multiplexer and the sockets need a restart, which the app starts and the
  service manager carries out.

## Consequences

- **Positive:** an install needs no file; a leaked copy of `secrets.json` without the key shows
  no secret; PostgreSQL stays optional and holds only the logbook (ADR 0024).
- **Negative / trade-offs:** the key is next to the secrets, so it does not protect against the
  service's own OS user. A lost key means the secrets must be typed again. Backups must include
  the settings folder.
- **Follow-ups:** none.
