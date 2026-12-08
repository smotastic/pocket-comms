# ADR 0030 — The memory core is agent memory, and personal life admin gets its own app

- **Status:** Accepted
- **Date:** 2026-12-08
- **Related:** ADR 0023; ADR 0026 (amended); issue #238
- **Approved by:** the owner's grilling of 2026-12-08 (issue #238, flight rules, section 2)

## TL;DR

The pocket apps stay the sources of truth, and no central store copies their data. The memory
core stays in Pocket Comms as the agents' memory and the planets' alert to-dos. It is not a
personal second brain. The flight archive stays apart from it. Personal life admin is the one real
need, and it gets its own pocket app later. Coding agents never read that app's data.

## Context

ADR 0026 said that the owner wants Pocket Comms "to become a second brain with notes and to-dos".
Issue #238 asked whether that is right before anything more is built. The questions were these:

- Does the owner need a separate personal knowledge base?
- Or are the pocket apps, all together, the knowledge base?

The facts at the time of the grilling:

- **The pocket apps already hold their own data.** Pocket Coach holds training. Pocket Home
  holds the heating. Pocket Lens holds photos. Pocket Learning holds cards. Pocket Galaxy holds
  worlds. Pocket Comms holds agent work, the logbook and the memory core.
- **The memory core holds agent memory.** It holds alert to-dos for the planets (all of them
  from pocket-cloud's monitoring) and about ten notes that agents keep.
- **The owner's work already has a second brain: Hippo.** It reads Teams messages, meetings and
  mail every morning. It turns them into tasks, waiting-for items, knowledge notes and a digest.
  It runs on the work Mac, one user per Mac.

The owner named one need that no app covers: **personal life admin**. This means appointments,
family, paperwork and ideas. The owner named no need to search across apps. The owner named no
need to copy app data into one place.

## Options

| Criterion                       | Do nothing | Memory core grows into a second brain | Central store of all app data | Own app for life admin   |
| ------------------------------- | ---------- | ------------------------------------- | ----------------------------- | ------------------------ |
| Covers personal life admin      | ❌         | ✅                                    | ✅                            | ✅                       |
| Coding agents stay away from it | ✅         | ❌ agents read the memory core        | ❌                            | ✅ own store, own access |
| Apps stay the sources of truth  | ✅         | ✅                                    | ❌ copies, which drift        | ✅                       |
| Pocket Comms stays about agents | ✅         | ❌                                    | ⚠️                            | ✅                       |
| Maintenance cost                | ✅ none    | ⚠️ in Comms                           | ❌ one adapter per app        | ⚠️ one more app          |

A fifth option was to add a personal profile to Hippo. It was rejected. Hippo runs on the work
Mac and reads Teams, so work data and private data would share one machine and one Brain.

## Decision

1. **The apps stay the sources of truth.** We will not build a central store that copies their
   data. We will not build a shared search across apps until a real need shows.
2. **The memory core stays in Pocket Comms. Its scope gets narrower: it is agent memory.** It holds the notes that
   agents and the brainstorm keep, and the to-dos of the planets, such as alert to-dos. It is not a
   personal second brain. The existing entries stay as they are; nothing moves.
3. **The flight archive stays apart from the memory core (ADR 0023).** The line between them:
   - **Project information** belongs to one piece of work and stops changing when the work
     merges. Examples: specs, plans, tasks, issues and pull requests. It lives in the flight
     archive and the tracker.
   - **Knowledge** outlives the work. Examples: notes in the memory core, and ADRs and the
     glossary in the planet. A note may name a flight, but it does not copy the flight.
4. **Personal life admin gets its own pocket app, built later.** It has the shape of Hippo:
   inputs become tasks, waiting-for items and a digest. Its first inputs are quick capture on the
   phone and photos of paper documents. Mail and calendar come later, if at all. A follow-up
   issue grills it.
5. **Coding agents never read personal life admin entries.** The life admin app has its own
   store and its own access. Missions, investigations and the `comms-notes` skill have no way to
   reach it.
6. **No cross-app notifications and no shared context hub now.** Each app keeps its own
   notifications. If one app later needs another app's data to decide something, it calls that
   app's API directly. An example is a learning reminder on a rest day. The owner gives consent
   in the app that asks, for that one purpose. A central service that collects context from
   every app needs a new ADR.

## Consequences

- **Positive:**
  - Pocket Comms stays a tool for agents.
  - Private life stays out of every coding agent's context.
  - No data is copied, so no copy can drift from its app.
  - The memory core needs no migration.
- **Negative / trade-offs:**
  - Questions across apps, such as "what did I do last week", have no answer.
  - The owner keeps one more app.
  - The life admin app cannot reuse the memory core's code directly. It can reuse Hippo's shape.
- **Follow-ups:**
  - Issue #240 grills the personal life admin app.
  - ADR 0026's context sentence about a second brain is replaced by this decision.
  - The glossary defines _knowledge_ and _project information_.
