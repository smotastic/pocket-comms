# ADR 0032 — Pocket buddies reach Pocket Comms through a home listener

- **Status:** Accepted
- **Date:** 2026-12-10
- **Related:** ADR 0028; ADR 0029; spec 070 (`pocket-comms/070-home-listener` in the flight
  archive)
- **Approved by:** the owner's grilling of 2026-12-10 (flight rules, section 2)

> **Amendment (2026-12-11, spec 071, issue #277).** The home listener also serves the pocket
> buddy's release firmware, so it serves three routes:
> `GET /home/v1/firmware/m5-stopwatch/latest` names the newest release firmware (version, size,
> SHA-256) and `GET /home/v1/firmware/m5-stopwatch/:version` answers its bytes. Both need a buddy
> token, as the voice message route does. The pocket buddy never asks Gitea: the firmware planet
> is private and Gitea speaks plain HTTP. Which planet and asset a board name means is fixed in
> the domain (`m5-stopwatch` is the planet `pocket-buddy-m5`). Release firmware comes from a
> Gitea planet only, through `tea` as it is logged in on the machine; a firmware planet on GitHub
> or GitLab has none, a limit next to ADR 0031 that the owner's grilling of 2026-12-11 accepted.
> Pocket Comms keeps the bytes of at most 4 versions in memory, so a stolen buddy token can also
> read the release firmware. Approved by the owner's grilling of 2026-12-11.

## TL;DR

A pocket buddy on an ESP32 board (the M5Stack Stopwatch) cannot run Tailscale. Pocket Comms gets
a **home listener**: a second HTTPS port, off by default, that serves only the route that
delivers a voice message and lets in only a request with a **buddy token**. The pocket buddy
trusts only the instance's own self-signed certificate, by its fingerprint.

## Context

The server listens on `127.0.0.1` and lets in the Tailscale login, the login cookie and the local
access token (ADR 0029). The pocket buddy's firmware lives in its own planet,
`pocket-buddy-m5`. It records voice messages anywhere and delivers them when it is on the home
Wi-Fi. It cannot join the tailnet, and it is not a program on the machine itself.

## Options

| Criterion                   | Home listener in Pocket Comms | Bridge service on the machine              | Public path (Funnel)      |
| --------------------------- | ----------------------------- | ------------------------------------------ | ------------------------- |
| Reachable from the internet | ✅ no                         | ✅ no                                      | ❌ yes                    |
| Services to run             | ✅ one                        | ❌ two                                     | ✅ one                    |
| What a stolen token can do  | ✅ deliver voice messages     | ⚠️ the bridge holds the local access token | ✅ deliver voice messages |

## Decision

We will add a home listener to the server:

- It is on only when the `homeListenerPort` setting is set (a restart applies it). It listens on
  `0.0.0.0`, so the home Wi-Fi reaches it.
- It speaks only HTTPS, with a self-signed certificate that Pocket Comms makes once in the
  settings folder (the key with mode `0600`). Settings shows its SHA-256 fingerprint; the pocket
  buddy's USB setup pins it.
- It serves only `PUT /home/v1/voice-messages/:id`. Every other path is `404`; the main API and
  the web app are never served on it.
- A request needs `Authorization: Bearer` with a buddy token. The owner makes a buddy token with
  a name in Settings; Pocket Comms shows it once and keeps it as a sealed secret
  (`buddyToken@<name>`, ADR 0028). Revoking it refuses it at once.
- A delivered voice message is turned into its transcription and sent to the brainstorm once per
  id, so the pocket buddy may retry.

## Consequences

- **Positive:** the pocket buddy delivers without Tailscale and without anything public; a lost
  pocket buddy is shut out by revoking its token.
- **Negative / trade-offs:** `0.0.0.0` also opens the port on the Tailscale interface and every
  other network of the machine; the one route and the token keep that narrow. macOS may ask once
  to allow incoming connections for Node.
- **Known limit:** the pocket buddy reaches Pocket Comms only on a network that reaches the
  machine; on the phone's hotspot it keeps the voice messages in its outbox.
- **Follow-ups:** over-the-air firmware updates, waiting-agent alerts, brainstorm replies and
  status on the pocket buddy are later specs.
