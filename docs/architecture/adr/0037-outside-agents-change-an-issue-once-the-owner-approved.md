# ADR 0037 — Outside agents read an issue and change it once the owner approved

- **Status:** Accepted
- **Date:** 2026-12-28
- **Related:** ADRs 0034 and 0035 (amended); ADR 0030; ADR 0028 of pocket-factory; issue #295; spec 075
  (`pocket-comms/075-change-issues-through-the-mcp-server` in the flight archive)
- **Approved by:** the owner's grilling of 2026-12-28 (issue #295, flight rules, section 2)

## TL;DR

The MCP server gets two more tools. `read_issue` reads one issue with its description. `update_issue`
changes the title and the description of one open issue, after the owner approved a card that shows the
changes. A tool token therefore opens more than ADR 0035 said: it reads issue descriptions and can
change open issues.

## Context

The owner creates issues through the bridge agent of pocket-bridge and wants to change them there too.
ADR 0035 lets a tool token read titles only. An agent that cannot read a description can only replace
all of it, and the owner loses text without seeing it.

## Options

| Criterion                      | Read tool, whole new text, card with changes | No read tool, replace all | Read tool, card with whole text |
| ------------------------------ | -------------------------------------------- | ------------------------- | ------------------------------- |
| Text the owner did not mention | ✅ stays                                     | ❌ lost                   | ✅ stays                        |
| The card shows removed text    | ✅                                           | ❌                        | ❌                              |
| What a leaked token reads      | ⚠️ descriptions too                          | ✅ titles only            | ⚠️ descriptions too             |

## Decision

- **`read_issue`** (read-only) answers one issue, open or closed: title, description, state, link and a
  version of its text.
- **`update_issue`** takes the version, and a new title, a new description or both. Without the approval
  mark it answers a Proposal that shows the new title and the removed and added lines, and changes
  nothing. It changes open issues only, and no label, comment or state.
- **No lost change.** When the version is not the current one, nothing is written and the agent must
  read the issue again. The approved call makes every check again.
- **A running mission gets a warning, not a refusal.** Its agent read the issue when it started, so the
  card says that it does not see the change.

## Consequences

- **Positive:** the owner changes an issue from the chat and sees exactly what changes; a new outside
  agent gets the same tools and the same card.
- **Negative / trade-offs:** the approval mark comes from the caller, so whoever holds a tool token can
  change open issues on every planet without the owner's card. A leaked tool token also reads the
  descriptions of all issues. The owner revokes it in Settings.
  While a mission starts, it still counts as waiting in the mission queue, so a change in these seconds
  gets no warning although its agent has the old text.
- **Follow-ups:** none.
