# AGENTS.md — comms-herdr

The Herdr mod that shows Pocket Comms in the Herdr desktop app (spec 057, ADR 0027). How to
install it is in [docs/herdr.md](../../docs/herdr.md).

- **Four mods, four builds.** `src/main.ts` is `pocket-comms`, `src/sessions.ts` the sidebar's
  `pocket-sessions` list, `src/agents.ts` its `pocket-agents` list and `src/resume.ts` the
  `pocket-resume` mod that types `claude --resume` into a lost terminal. A mod must be one file, so
  each is its own `vite build --mode <mod>` (`vite.config.ts`, the `build` target); a module two
  mods share, such as `git-place.ts`, is copied into each. Their logic is in the `*-model.ts` files.
- **A client like the web app.** It reaches comms only through the contract's typed client
  (`type:device`, dependency-cruiser's `no-server-code-in-device`). A new call goes through
  `src/comms.ts`; a new endpoint goes into the contract first.
- **The Herdr engine is not a browser.** No DOM, no Node, no streams. `setTimeout` exists but
  throws, so never use an Effect timer (`Effect.timeout`, `Effect.sleep`, `Schedule`); time with
  `cx.timer` in the view (`comms.spec.ts` proves the client works with a throwing `setTimeout`).
  `src/platform.ts` adds UTF-8 text encoding and an `AbortController`; `main.ts` imports it first.
  Herdr's `fetch` answers without headers: each endpoint the mod calls must answer one content
  type per status. It cannot follow server-sent events: read endpoints answer once.
- **Herdr's modules** (`gpui-kit`, `gpui-base`, `herdr`) stay external in the bundle.
  `src/herdr-modules.d.ts` types only the members the mod uses; add a member there, as
  Herdr's generated `~/.config/herdr-app/gpui-kit.d.ts` declares it, before you use it.
- **Never keep a `cx`.** Every callback gets its own; pass it on, as the tabs do.
- **`src/herdr-engine.spec.ts` runs the client as Herdr does**: without the web APIs Herdr lacks
  and with a throwing `setTimeout`. A new API the client needs shows up there first.
- **A live check on the host** runs a separate Herdr window with its own home, so the owner's stays
  as it is. The home path must be short (a socket lives in it):
  `HERDR_APP_HOME=/tmp/<short> <Herdr.app>/Contents/MacOS/Herdr &`, unpack `pnpm --silent herdr:pack`
  there, then `HERDR_APP_HOME=… herdr-app do layout.switch --name pocket-comms` and
  `herdr-app shot`. Stop only that process afterwards.
- **Logic is tested in Node** (`*-model.ts`, `poll.ts`, `comms.ts` over a fake Herdr fetch). The view
  is checked with `herdr-app check` on the built mod, which CI cannot run.
- **Look:** Vesper Neon, dusk (`src/theme.ts`, `herdr-app/themes/pocket-neon.json`). The layout in
  `herdr-app/layouts/` is Herdr's `main` layout with the comms column; its `server` prop is filled
  by `pnpm herdr:pack`, and its `token` prop (the local access token, for a server without
  Tailscale) from `COMMS_TOKEN` when it is set.
