# Tasks 041 — pocket-comms: the planet profile

- **Plan:** [plan.md](./plan.md)

Each task is small and independently testable, a vertical slice where possible. Tick its checkbox
in the task's own commit.

- [x] **T01** — Read the planet profile: `profileOf` with `verify`, `conventions`, `deploy`,
      optional `releases` and `migrations`; `releaseSettingsOf` as its view, unchanged in its results.
  - Serves: 1, 2, 3
  - Gate: `pnpm nx test comms-domain` (new `profile.spec.ts`, `release.spec.ts` unchanged and
    green)

- [x] **T02** — Preflight reads the profile: `verify-command` replaces `verify-script`; the
      planets use case reads AGENTS.md for it and no longer `package.json`; the contract's check
      names, the web app's check names.
  - Serves: 4, 7
  - Gate: `pnpm nx run-many -t test -p comms-domain comms-application comms-web`

- [x] **T03** — The `forge` check: `originHost`, `NotOnGitea` with the host, "<host> is a forge
      Pocket Comms does not support."; contract and web names.
  - Serves: 5, 7
  - Gate: `pnpm nx run-many -t test -p comms-domain comms-application comms-web`

- [x] **T04** — The `deploy-recipe` deploy check: the profile's `deploy` in the deploy facts,
      first among the deploy checks, gating `deploys`; contract and web names.
  - Serves: 6
  - Gate: `pnpm nx run-many -t test -p comms-domain comms-application comms-web`

- [x] **T05** — Refuse missions and Autopilot on an unsupported forge: `ForgeNotSupportedError`
      in `choose`, a 409 in the API and the contract, the accepted OpenAPI change, the regenerated
      `openapi.json`; the web offers only manual there and says why.
  - Serves: 8, 9, 10
  - Gate: `pnpm nx run-many -t test -p comms-application comms-api comms-web` and
    `pnpm openapi:check`, `pnpm openapi:diff`

- [x] **T06** — The seed's exclusions from `COMMS_SEED_EXCLUDE`; `LEFT_OUT_OF_SEED` and
      `SEEDED_APPS` removed; the apps seed allows none; README lists the setting.
  - Serves: 11, 12
  - Gate: `pnpm nx run-many -t test -p comms-domain comms-application comms-server`

- [x] **T07** — The flight skills read the profile: `flight-implement` runs its `verify`,
      `flight-ship` its `conventions` and reads its `deploy`; no profile asks the owner.
  - Serves: 13, 14, 15
  - Gate: `pnpm nx test comms-server` (skills spec) and a read of both skills

- [x] **T08** — pocket-comms' own profile, the glossary's Planet profile, the roadmap's step 6,
      the ADR index (0018 and 0020 amended by 0022).
  - Serves: 16, 17, 18
  - Gate: `pnpm format:check` and `profileOf` of the new AGENTS.md read in a domain test fixture
    (go, deploys)

- [x] **T09** — The local checks of the whole change.
  - Serves: all
  - Gate: `OPENAPI_BASE_REF=origin/master pnpm verify:local`
