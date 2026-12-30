# ADR 0034 — Outside agents reach the tools at `/mcp` with a tool token

- **Status:** Accepted (amended by ADR 0035: two more tools, `list_issues` and `send_on_mission`; and by
  ADR 0036: `planet_status`, which names the agents of a planet; and by ADR 0037: `read_issue` and
  `update_issue`; and by ADR 0038: `start_issue`)
- **Date:** 2026-12-19
- **Related:** ADR 0029 (amended); ADR 0030; ADR 0028 of pocket-factory; ADR 0029 of pocket-bridge;
  issue #283; spec 073 (`pocket-comms/073-mcp-server-for-planets-and-issues` in the flight archive)
- **Approved by:** the owner's grilling of 2026-12-19 (issue #283, flight rules, section 2)

## TL;DR

Pocket Comms serves an MCP server (Model Context Protocol) at `/mcp` with two tools,
`list_planets` and `create_issue`, for the bridge agent of pocket-bridge. Only a **tool token**
lets a request in: a named secret the owner makes and revokes in Settings, sealed in the settings
folder. The owner's own access of ADR 0029 does not open `/mcp`, and a tool token opens nothing
else.

## Context

The owner wants to speak an idea to the bridge agent and get an issue on the correct planet. The
bridge agent calls each pocket app's tools through that app's MCP server, and the app checks a
bearer token (ADR 0028 of pocket-factory). The caller is the pocket-bridge server, a program on
the home server that reaches Pocket Comms over the tailnet. ADR 0029 knows three kinds of access,
all for the owner: the Tailscale login, the login cookie and the local access token, which counts
only on `127.0.0.1`. None fits a server that calls over the tailnet.

## Options

| Criterion                         | Tool tokens at `/mcp` only | Local access token on the tailnet name | Tailscale login only       |
| --------------------------------- | -------------------------- | -------------------------------------- | -------------------------- |
| Works for a server on the tailnet | ✅                         | ✅                                     | ⚠️ only from an owned node |
| Revoke one caller                 | ✅ by name, at once        | ❌ one token for every program         | ❌                         |
| What a leaked token opens         | ✅ the two tools           | ❌ the whole app                       | ➖ no token                |
| Fits ADR 0028 of pocket-factory   | ✅ a bearer token          | ✅                                     | ❌ no bearer token         |

## Decision

- **`/mcp` takes only tool tokens.** The access guard of ADR 0029 passes `/mcp` to the MCP
  server's own check. The check compares the bearer token with every stored tool token in constant
  time and answers 401 otherwise, on `127.0.0.1` and on the tailnet name alike. The tokens are read
  at each request, so a revoked one is refused at once. The Tailscale login, the login cookie and
  the local access token do not open `/mcp`.
- **A tool token opens nothing else.** Every other route keeps the access of ADR 0029.
- **Tool tokens live in Settings.** The owner makes one with a name, such as `pocket-bridge`; it is
  shown once and sealed in the settings folder as `toolToken@<name>` (ADR 0028), as buddy tokens
  are. Settings lists them by name and revokes them.
- **The tools.** `list_planets` (read-only) lists the planets whose `origin` is on a forge, with
  the forge's repository description. `create_issue` creates an issue with the owner's login on the
  machine (ADR 0031), without the brainstorm and without approval, and answers its number and
  link. They return no personal data and no other data of Pocket Comms (ADR 0030).
- **The package.** `mcpServerLayer` of `@smotastic/pocket-agent` serves them; since agent 0.8.0 it
  takes the app's own check, `authorize`, in place of one fixed token.

## Consequences

- **Positive:** pocket-bridge files issues on the correct planet; each caller has its own token,
  revoked without a restart; a leaked tool token creates issues but reads no conversation, agent
  or setting.
- **Negative / trade-offs:** whoever holds a tool token can create issues on every planet with the
  owner's forge login; the token stays in the caller's server settings only. A forge description
  is read at each `list_planets` call, one request per planet.
- **Follow-ups:** none.
