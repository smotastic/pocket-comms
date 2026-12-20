# ADR 0029 — Local access with a login link, next to Tailscale

- **Status:** Accepted (amended by ADR 0034: `/mcp` takes only tool tokens)
- **Date:** 2026-12-07
- **Related:** ADR 0025; ADR 0028; spec 058 (`pocket-comms/058-settings-in-the-app` in the flight
  archive)
- **Approved by:** the owner's grilling of 2026-12-07 (flight rules, section 2)

## TL;DR

Tailscale becomes optional. Next to the Tailscale identity check, the server lets in a browser on
the machine itself that opened a one-time **login link**, and a program of the same OS user that
sends the **local access token**.

## Context

The server listens on `127.0.0.1` and trusts only the `Tailscale-User-Login` header that
`tailscale serve` adds. The owner wants to run Pocket Comms on machines where they work, without
Tailscale. The agents can run commands, so a request without a check would let other OS users,
or a web page that tricks the browser (DNS rebinding), control them.

## Options

| Criterion                    | Login link and token | Host and Origin check only | No check on localhost |
| ---------------------------- | -------------------- | -------------------------- | --------------------- |
| Other OS users               | ✅ refused           | ❌ let in                  | ❌ let in             |
| DNS rebinding                | ✅ refused           | ✅ refused                 | ❌ let in             |
| Programs (skills, Herdr mod) | ✅ token             | ⚠️ any local program       | ⚠️ any local program  |

## Decision

We will accept three kinds of access, each optional, and refuse every other request with `403`:

- **Tailscale:** the `Tailscale-User-Login` header matches the allowed login, a setting. Without
  an allowed login, every request with the header is refused.
- **Login cookie:** `pocket-comms install` and `pocket-comms open` print a login link,
  `http://127.0.0.1:<port>/login?token=…`, valid once and for 10 minutes. It sets an HTTP-only,
  `SameSite=Strict` cookie for 30 days.
- **Local access token:** `Authorization: Bearer` with the token in the settings folder (mode
  `0600`), for the comms skills, the Herdr mod and the buddy.

The cookie and the token count only on a request without the Tailscale header and without a
proxy's headers (`X-Forwarded-For`, `Tailscale-Funnel-Request`) whose `Host` is `127.0.0.1:<port>`
or `localhost:<port>`; the cookie also needs no foreign `Origin`. The Tailscale header counts only
on the machine's tailnet name (`*.ts.net`) as `Host`, with no foreign `Origin`, so a web page that
rebinds its own name to this machine cannot set it.

## Consequences

- **Positive:** an instance runs without Tailscale; the Mac mini can open its own app.
- **Negative / trade-offs:** a wrong allowed login locks Tailscale out; `pocket-comms open` on the
  machine is the way back in. A program of the service's OS user can read the token.
- **Known limit:** the server trusts the `Tailscale-User-Login` header that `tailscale serve`
  sets, as it did before this ADR. Another OS user of the same machine can send that header to
  `127.0.0.1` itself, with the tailnet name as `Host`, and get in when Tailscale is on. Only an
  identity from tailscaled itself (such as `tsnet` with WhoIs) closes this; that is a decision of
  its own. On a machine with other users, leave the Tailscale login empty.
- **Known limit:** browsers do not keep cookies apart by port, so another server on
  `127.0.0.1` that the owner opens in the same browser receives the login cookie.
- **Follow-ups:** none.
