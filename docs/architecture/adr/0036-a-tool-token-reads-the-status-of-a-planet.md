# ADR 0036 — A tool token reads the status of a planet

- **Status:** Accepted
- **Date:** 2026-12-26
- **Related:** ADR 0034 (amended); ADRs 0030 and 0035; ADR 0039 of pocket-bridge; issue
  smotastic/pocket-bridge#32; spec 009 (`pocket-bridge/009-planet-detail` in the flight archive)
- **Approved by:** the owner's grilling of 2026-12-26 (issue smotastic/pocket-bridge#32, flight rules,
  section 2)

## TL;DR

The MCP server gets one more read-only tool, `planet_status`. It gives the missions, the agents by name
and status, the autonomy level and the preflight of one planet. A tool token therefore reads more than
ADR 0034 said.

## Context

The native app of pocket-bridge gets a detail view of a planet. It shows the flight status, the agents
and the settings of the planet. The pocket-bridge server reads Pocket Comms only through `/mcp` with a
tool token. `list_issues` names the state of a mission only while its issue is open, so it shows no
release and no deploy. ADR 0034 says that a leaked tool token reads no agent and no setting.

## Options

| Criterion                           | One tool `planet_status` | More fields in `list_issues` | The HTTP API for pocket-bridge |
| ----------------------------------- | ------------------------ | ---------------------------- | ------------------------------ |
| Shows a release and a deploy        | ✅                       | ❌ their issues are closed   | ✅                             |
| What a leaked token opens           | ✅ names and states only | ✅ names and states only     | ❌ conversations and writes    |
| Other callers of the tool are quiet | ✅ no change for them    | ⚠️ a longer answer           | ✅                             |

## Decision

- **`planet_status`** (read-only) takes a planet and gives:
  - its missions that run, wait in the mission queue or need the owner: the issue's number and title,
    the lane, the state, whether the owner must act, and the released versions;
  - its agents: name and status. No title, folder, branch, conversation or screen;
  - the autonomy level, chosen and in effect;
  - the preflight: the result, whether the planet deploys, and each check with its reason.
- **It changes nothing.** A change of a setting, a Deploy or an Abort needs a new decision.
- **Agents that cannot be read are left out,** so the rest still arrives. An empty list means that no
  agent runs.

## Consequences

- **Positive:** pocket-bridge shows a planet with one more read; the bridge agent can answer what
  happens on a planet.
- **Negative / trade-offs:** a leaked tool token also reads the names and states of agents, the titles of
  issues on missions and the reasons of the preflight checks. The owner revokes it in Settings.
- **Follow-ups:** the settings of a planet from pocket-bridge, when the owner asks for them.
