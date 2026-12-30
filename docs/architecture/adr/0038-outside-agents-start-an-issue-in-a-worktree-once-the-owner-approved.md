# ADR 0038 — Outside agents start an issue in a worktree once the owner approved

- **Status:** Accepted
- **Date:** 2026-12-30
- **Related:** ADR 0034 (amended); ADRs 0015, 0019 and 0035; ADR 0028 of pocket-factory; issue #298;
  spec 076 (`pocket-comms/076-start-issues-through-the-mcp-server` in the flight archive)
- **Approved by:** the owner's grilling of 2026-12-30 (issue #298, flight rules, section 2)

## TL;DR

The MCP server gets one more tool, `start_issue`. It starts one open issue in a new worktree with a
Claude agent, without a mission, after the owner approved a card. A tool token can therefore start an
agent that works with the owner's own logins.

## Context

From the chat of pocket-bridge the owner can begin work only with a mission (ADR 0035). A mission works
alone, as the mission bot, and merges. Some work the owner wants to follow and steer themselves, as with
**Start now** in the app. The owner also asked for a queue; Herdr has none, and the mission queue exists.

## Options

| Criterion                        | A tool of its own, with approval | A lane "direct" in `send_on_mission` | A new queue of direct starts   |
| -------------------------------- | -------------------------------- | ------------------------------------ | ------------------------------ |
| Difference to a mission is clear | ✅                               | ❌ it is no mission                  | ⚠️ two queues with other rules |
| The card names branch and notes  | ✅                               | ⚠️ one card for up to 10 issues      | ✅                             |
| New stored data                  | ✅ none                          | ✅ none                              | ❌ a queue and its turns       |

## Decision

- **`start_issue`** takes one issue, and optionally notes and a Claude model. Without the approval mark it
  answers a Proposal that names the title, the new branch, the model and the notes, and starts nothing.
- **The same start as in the app.** It uses the app's own use case: the suggested branch, the issue as the
  first prompt, the in-progress label. The agent runs as the owner, not as the mission bot.
- **No double work.** It refuses an issue that has a worktree or an unfinished mission.
- **To queue is `send_on_mission`.** There is no second queue.
- **An answer within 8 seconds,** as in ADR 0035. The start goes on after the answer, and `planet_status`
  shows its agent.

## Consequences

- **Positive:** the owner creates an issue in the chat and then starts or queues it there; a new outside
  agent gets the same tool and the same card.
- **Negative / trade-offs:** the approval mark comes from the caller, so whoever holds a tool token can
  start agents on every planet, with their own notes in the first prompt and with the owner's logins, also
  on a planet at the autonomy level manual. The owner revokes the token in Settings.
- **Follow-ups:** none.
