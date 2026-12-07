# ADR 0027 — Pocket Comms in Herdr is a native mod over the typed client

- **Status:** Accepted (amended by spec 062)
- **Date:** 2026-12-07
- **Related:** ADR 0008; ADR 0015; spec 057 (`pocket-comms/057-comms-in-herdr` in the flight
  archive); issue #178
- **Approved by:** the owner's grilling of 2026-12-07 (issue #178, flight rules, section 2), and
  the owner's decision on the entries endpoint of the same day

> **Amendment (2026-12-07, spec 062).** The release tarball carries the built mod, layout, theme
> and background (`herdr-app/`), and `pocket-comms herdr` hands them out with the server's address
> in the layout: as a tar on stdout, or `--to <folder>` on the same machine (then, without
> Tailscale, with the local access token). `pnpm herdr:pack` stays for an unreleased mod.

## TL;DR

Pocket Comms shows inside the Herdr desktop app as a **native Herdr mod**, built from
`apps/comms-herdr`. It is a second client of the comms API, next to the phone app. It uses the
contract's typed client over Herdr's own `fetch`. Because Herdr cannot follow a server-sent events
stream, the API gets one read endpoint, `GET /api/v1/brainstorm/entries`.

## Context

The owner runs the agents in the Herdr app and wants the cockpit next to its terminals. Herdr's
mods are JavaScript that describes native GPUI elements; its guide says a mod cannot use HTML, CSS
or a web view. So the React web app cannot be embedded.

The Herdr JS engine has `fetch`, but its answer has only a status, `text()` and `json()`, and it
gives the body only when the response ends. It has no `TextEncoder`, `TextDecoder`,
`AbortController`, `Headers`, `Request`, `Response` or streams (checked with `herdr-app check`).
The brainstorm's entries reach clients only through the events stream.

## Options

| Criterion                     | Native mod, typed client | Native mod, hand-written fetch | Wait for a web view |
| ----------------------------- | ------------------------ | ------------------------------ | ------------------- |
| Works in Herdr today          | ✅                       | ✅                             | ❌                  |
| Contracts first (principle 3) | ✅                       | ❌                             | ✅                  |
| Bundle size                   | ⚠️ Effect, about 650 kB  | ✅ small                       | —                   |
| Engine gaps to fill           | ⚠️ three small globals   | ✅ none                        | —                   |

For the entries: a read endpoint (chosen), reading the stream with `curl --max-time` through
`exec` (a workaround that needs curl), or no Brainstorm tab yet.

## Decision

1. The Herdr UI is a mod built from `apps/comms-herdr` (TypeScript, bundled by Vite into one
   `main.js`). `gpui-kit`, `gpui-base` and `herdr` stay external. The app is tagged
   `scope:comms` and `type:device`: like the buddy and the web app, it reaches comms only through
   the contract.
2. The mod uses the contract's `HttpApiClient` over Effect's fetch layer. It provides Herdr's
   `fetch`, adapted, as `FetchHttpClient.Fetch`. A first module installs UTF-8 `TextEncoder` and
   `TextDecoder` and an `AbortController` on `globalThis` when the engine has none.
3. The mod reaches the instance at its tailnet address, given as a layout prop. The owner's
   Tailscale login is the access check, as on the phone.
4. `GET /api/v1/brainstorm/entries?after=n` answers once with the stored entries after `n`, in the
   stream's entry shape. The mod polls it and the state. The stream stays for the web app. The
   reply that Pi is still writing (the draft) is in the stream only, so Herdr shows a message once
   it is stored.
5. The mod ships with a `pocket-comms` layout and a `pocket-neon` theme. `pnpm herdr:pack` writes
   them as a tar to stdout, so the owner installs any checkout over ssh.

## Consequences

- Herdr is a second client; a new screen in the web app does not reach Herdr by itself.
- Herdr's gpui-kit API may change between versions; the app types only what it uses.
- A Herdr fetch without response headers works only where one content type answers per status.
  New calls must keep that or the adapter must learn the headers.
- CI cannot run Herdr: `herdr-app check` and a look at the window stay local steps.
