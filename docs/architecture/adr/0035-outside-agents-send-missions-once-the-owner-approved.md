# ADR 0035 — Outside agents read open issues and send missions once the owner approved

- **Status:** Accepted (amended by ADR 0037: `read_issue` answers an issue's text)
- **Date:** 2026-12-23
- **Related:** ADR 0034 (amended); ADR 0030; ADRs 0018 and 0019; ADR 0028 of pocket-factory; ADR
  0033 of pocket-bridge; issue #287; spec 074
  (`pocket-comms/074-send-issues-on-missions-from-the-bridge` in the flight archive)
- **Approved by:** the owner's grilling of 2026-12-23 (issue #287, flight rules, section 2)

## TL;DR

The MCP server gets two more tools. `list_issues` reads a planet's open issues without their text.
`send_on_mission` sends 1 to 10 issues on missions, after the owner approved one card that names
them all. A tool token therefore opens more than ADR 0034 said: it reads issue titles and can send
missions.

## Context

The owner creates issues through the bridge agent of pocket-bridge and wants to send them on a full
flight or a hop from the same chat. ADR 0034 limits a tool token to planet names, descriptions and
new issues. To send an issue the owner names in words, the bridge agent must find its number. A
mission merges and may deploy code, so it needs more care than a new issue.

pocket-bridge asks the owner before every write and shows one card at a time. A tool with an
approval of its own (ADR 0028 of pocket-factory) gives that card its text.

## Options

| Criterion                          | One tool for several issues, with approval | One tool per issue, with approval | No approval in Pocket Comms |
| ---------------------------------- | ------------------------------------------ | --------------------------------- | --------------------------- |
| Cards for several issues           | ✅ one                                     | ❌ one per issue                  | ✅ one                      |
| The card names titles and lanes    | ✅                                         | ✅                                | ❌ only planet and number   |
| A wrong number shows before a send | ✅ no card opens                           | ✅                                | ❌ only after the approval  |

## Decision

- **`list_issues`** (read-only) answers a planet's open issues: number, title, link, the lane of the
  lane label and the state of the unfinished mission. It answers no issue text.
- **`send_on_mission`** takes 1 to 10 issues, each with its planet, number and lane. Without the
  approval mark it answers a Proposal that names each issue's title and lane, and sends nothing.
- **The same checks as in the app.** Each approved issue goes through the one send of Mission
  Control: autonomy level, preflight, bot token, lane label, mission queue. An outside agent gets no
  way around them.
- **Each issue on its own.** A refused issue does not stop the others; the answer says for each
  whether it was sent, not sent and why, or is unconfirmed.
- **An answer within 8 seconds.** pocket-bridge waits 10 seconds. The sending goes on after the
  answer, and `list_issues` shows how it ended.

## Consequences

- **Positive:** the owner sends missions from the chat, with one approval for several issues; a new
  outside agent gets the same tools and the same card.
- **Negative / trade-offs:** the approval mark comes from the caller, so whoever holds a tool token
  can send missions without the owner's card, on the planets whose autonomy level allows missions. A
  leaked tool token also reads the titles of the open issues. The owner revokes it in Settings.
- **Follow-ups:** none.
