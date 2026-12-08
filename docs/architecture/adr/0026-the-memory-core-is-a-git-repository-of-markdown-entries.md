# ADR 0026 — The memory core is a git repository of Markdown entries

- **Status:** Accepted (amended by spec 055, spec 056, [ADR 0028](0028-settings-live-in-the-settings-folder-with-encrypted-secrets.md), [ADR 0030](0030-the-memory-core-is-agent-memory-and-personal-life-admin-gets-its-own-app.md) and spec 066)
- **Date:** 2026-12-05
- **Related:** ADR 0019 (amended); ADR 0023; ADR 0024; spec 051 (`pocket-comms/051-memory-core-and-alert-to-dos`
  in the flight archive); issue #45
- **Approved by:** the owner's grilling of 2026-12-05 (issue #45, flight rules, section 2)

> **Amendment (2026-12-06, spec 055, issue #208).** Notes are filled. A note adds `updated`,
> `planet` (`null` for every planet) and `summary` (one line) to the base frontmatter; an older
> note reads with `updated` as `created`, no planet and an empty summary. Agents (the
> `comms-notes` skill) and the brainstorm create, replace and delete notes alone through the API,
> one commit each, with no approval by the owner, who sees every change on the memory core
> screen. Every memory core endpoint lives under `/api/v1/memory`: `POST /memory/alerts`,
> `/memory/todos/{id}...` and `/memory/notes...`; the old `/alerts` and `/todos` paths are gone
> in the same release. Approved by the owner's grilling of 2026-12-06.

> **Amendment (2026-12-07, spec 056, issue #210).** The memory core can live on any **git host**:
> Gitea, GitHub or GitLab, also self-hosted. The owner sets the git host, the repository and a
> token in the app (Settings, Memory core), not in the configuration; `COMMS_MEMORY_CORE` is read
> only once, to copy an older setting as the app's Gitea with the mission bot. The setting and the
> token are `memory-core.json` in the state folder (mode 600). One adapter per git host reads the
> token's user, finds the repository and checks the right to push before a setting is kept; the
> commits are by the token's user, or by the mission bot when the owner chooses it on the app's
> Gitea. git gets the token per command in its environment (`http.extraHeader`), never in a file:
> git's credential store erases a token after one refused login. A move to another repository is
> refused while commits are unpushed; an empty new repository gets the current history, one with
> commits keeps its own entries. Approved by the owner's grilling of 2026-12-07.

> **Amendment (2026-12-07, ADR 0028, spec 058).** `memory-core.json` moves from the state
> folder to the settings folder, and its token is encrypted with the settings key.

> **Amendment (2026-12-08, ADR 0030, issue #238).** The memory core is agent memory: the notes
> of agents and the brainstorm, and the planets' to-dos. It does not become a personal second
> brain, as the context below says. Personal life admin gets its own app, which agents never read.

> **Amendment (2026-12-08, spec 066).** The memory core can be **local**, with no remote: a git
> repository on `main` in the state folder that Pocket Comms commits to as
> `Pocket Comms <pocket-comms@localhost>` and never fetches or pushes. A new instance, with no
> `memory-core.json` and no `COMMS_MEMORY_CORE`, starts local. Adding a remote pushes the local
> history to an empty repository; a repository with commits is taken only while the local core has
> no to-do and no note, and is refused otherwise, so two histories never merge. A memory core on a
> git host can go back to local and keeps its clone, its history and any unpushed commit.

## TL;DR

Pocket Comms gets a **memory core**: one git repository per instance of Markdown entries (to-dos
now, notes later). Pocket Comms is its only writer and commits as the mission bot; agents reach
it through the API. The first use is alerts: an alert becomes a to-do, and the owner starts an
investigation from it with one tap.

## Context

Issue #45 asked for an Investigate button on Discord alerts. The alerts come from Alertmanager and
Grafana through a plain Discord webhook, which cannot carry interactive buttons; a real button
needs a public endpoint (which breaks the Tailscale-only boundary) or a Discord bot. The owner
also wants Pocket Comms to become a second brain with notes and to-dos. So the alert goes to a
store that Pocket Comms owns, and the owner acts on it in the app.

A to-do is not an issue: it can be work outside any planet, and a note is knowledge, not work.
The logbook (ADR 0024) is append-only and not meant for the owner to edit or read outside the app.

## Options

| Criterion                         | Git repository of Markdown | Local folder only | PostgreSQL table |
| --------------------------------- | -------------------------- | ----------------- | ---------------- |
| History of every change           | ✅ git                     | ❌                | ⚠️ own code      |
| Readable and editable outside     | ✅ Gitea, Obsidian         | ✅ on the server  | ❌               |
| Works on any machine of the owner | ✅ clone                   | ❌ server only    | ⚠️ with the app  |
| Needs a migration                 | ✅ none                    | ✅ none           | ❌ yes           |

## Decision

- **One memory core per instance**, named by the setting `COMMS_MEMORY_CORE` (its git URL on the
  app's Gitea). This instance's is `smotastic/memory-core`, default branch `main`.
- **Pocket Comms is the only writer.** It keeps a clone in its state folder, pulls before every
  write, commits once per change and pushes as the **mission bot**. This widens ADR 0019: the bot
  also writes the memory core. A failed push keeps the commit; the next write pushes it.
- **Agents never push to it.** They speak to it through the Pocket Comms API, so its default
  branch may be `main`, unlike the flight archive's (ADR 0023).
- **Entries by kind.** `todos/<id>.md` and `notes/<id>.md`, each with the same base frontmatter
  (`id`, `kind`, `created`, `tags`), plus a `README.md` that describes the layout. A to-do adds
  `status`, `source`, `planet`, `alert`, `resolved`, `agent` and `from` (a later `[[note-id]]`
  wiki link). The domain renders and parses the format; a file it cannot read is skipped.
- **Alerts arrive through the normal API**, behind the Tailscale identity check: pocket-cloud's
  containers call the home server's tailnet URL and arrive with the owner's login. There is no
  token and no route outside the guard.

## Consequences

- **Positive:** notes can come later as a new kind, not a new store; the owner can read and edit
  entries in Gitea or Obsidian; no migration.
- **Negative / trade-offs:** a git round trip on every write; an edit by the owner in Gitea while
  Pocket Comms writes can fail one write (it never forces a push); the mission bot needs write
  access to one more repository.
- **Follow-ups:** notes, to-dos by hand, and to-dos from notes are later flights.
