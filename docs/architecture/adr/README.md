# Architecture Decision Records (ADR)

One file per decision, copied from [`0000-template.md`](0000-template.md) and named
`NNNN-kebab-title.md` with a 4-digit, sequential number.

## Lifecycle

- **Status** is `Proposed`, `Accepted`, `Superseded by ADR-XXXX` or `Deprecated`. The index below
  shows the same status as the file.
- A `Proposed` ADR is a draft and may change freely. An `Accepted` ADR's decision is not
  rewritten.
- **Amendment:** a later ADR changes part of an accepted one. Set the old status to
  `Accepted (amended by ADR NNNN)`.
- **Supersession:** the decision changes. Write a new ADR and set the old status to
  `Superseded by ADR-NNNN`.
- **Fact drift:** when the code no longer matches the supporting text, prepend a dated note
  (`> **As-built note (YYYY-MM-DD).** …`) instead of rewriting the text.

Accepting an ADR needs the human owner's approval.

## Index

ADRs before 0017 cite the principles of constitution 2.x. Principles 1 to 3 keep their numbers,
principle 6 is now 4, and principles 4, 5 and 7 to 10 are now the flight rules, where the owner's
spec and plan approval became the grilling (ADR 0016).

| ADR                                                                                       | Title                                                                       | Status                                               |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------- |
| [0001](0001-adopt-the-template-ruleset.md)                                                | Adopt the template ruleset                                                  | Accepted (amended by ADR 0017)                       |
| [0002](0002-adopt-effect-as-the-backend-base.md)                                          | Adopt Effect as the backend base                                            | Accepted                                             |
| [0003](0003-hexagonal-architecture-with-effect-services.md)                               | Hexagonal architecture with Effect services                                 | Accepted                                             |
| [0004](0004-persistence-with-effect-sql-on-postgresql.md)                                 | Persistence with effect/sql on PostgreSQL                                   | Accepted                                             |
| [0005](0005-rest-apis-with-effect-httpapi-and-generated-openapi.md)                       | REST APIs with Effect HttpApi and generated OpenAPI                         | Accepted                                             |
| [0006](0006-one-inbound-port-per-resource.md)                                             | One inbound port per resource                                               | Accepted                                             |
| [0007](0007-nx-monorepo-with-one-package-per-layer.md)                                    | Nx monorepo with one package per layer                                      | Accepted                                             |
| [0008](0008-react-and-vite-web-apps-with-the-typed-api-client.md)                         | React and Vite web apps with the typed API client                           | Accepted (amended by ADRs 0009, 0011)                |
| [0009](0009-design-system-with-dtcg-tokens-and-a-css-modules-ui-kit.md)                   | Design system with DTCG tokens and a CSS Modules UI kit                     | Accepted                                             |
| [0010](0010-observability-with-effects-otlp-exporter.md)                                  | Observability with Effect's OTLP exporter                                   | Accepted                                             |
| [0011](0011-tanstack-router-and-query-for-web-apps.md)                                    | TanStack Router and Query for web apps                                      | Accepted                                             |
| [0012](0012-an-agent-runtime-port-with-a-pi-adapter.md)                                   | An agent runtime port with a Pi adapter                                     | Accepted (amended by ADR 0014)                       |
| [0013](0013-adopt-the-shared-ci-package-and-a-single-job-gate.md)                         | Adopt the shared CI package and a single-job gate                           | Accepted                                             |
| [0014](0014-run-the-brainstorm-chat-on-the-shared-agent-package.md)                       | Run the brainstorm chat on the shared agent package                         | Accepted                                             |
| [0015](0015-a-multiplexer-port-with-switchable-herdr-hc-and-rex-adapters.md)              | A multiplexer port with switchable Herdr, hc and Rex adapters               | Accepted                                             |
| [0016](0016-pocket-comms-owns-the-workflow-and-the-flight-rules.md)                       | Pocket Comms owns the workflow and the flight rules                         | Accepted (amended by ADR 0023)                       |
| [0017](0017-take-up-the-flight-rules-cut-of-the-template.md)                              | Take up the flight-rules cut of the template                                | Accepted                                             |
| [0018](0018-planets-are-registered-and-preflight-is-computed-from-facts.md)               | Planets are registered, and preflight is computed from facts                | Accepted (amended by ADRs 0022, 0024, 0031 and 0033) |
| [0019](0019-missions-run-as-a-bot-in-the-planets-worktrees-queued-by-comms.md)            | Missions run as a bot in the planets' worktrees, queued by Pocket Comms     | Accepted (amended by ADRs 0026 and 0031)             |
| [0020](0020-missions-deploy-through-pocket-clouds-deploy-script-with-bot-cut-releases.md) | Missions deploy through pocket-cloud's deploy script, with bot-cut releases | Accepted (amended by ADRs 0022, 0025 and 0031)       |
| [0021](0021-autopilot-triages-with-pi-and-sends-hops-in-a-night-window.md)                | Autopilot triages with Pi and sends hops in a night window                  | Accepted                                             |
| [0022](0022-a-planet-declares-its-profile-and-an-instance-configures-the-rest.md)         | A planet declares its profile, and an instance configures the rest          | Accepted (amended by ADRs 0031 and 0033)             |
| [0023](0023-flight-artifacts-live-in-the-instances-flight-archive.md)                     | Flight artifacts live in the instance's flight archive                      | Accepted                                             |
| [0024](0024-the-logbook-lives-in-postgresql.md)                                           | The logbook lives in PostgreSQL                                             | Accepted                                             |
| [0025](0025-a-standalone-install-from-a-release-tarball-and-one-configuration-file.md)    | A standalone install from a release tarball and one configuration file      | Accepted (amended by ADRs 0028, 0029 and 0031)       |
| [0026](0026-the-memory-core-is-a-git-repository-of-markdown-entries.md)                   | The memory core is a git repository of Markdown entries                     | Accepted (amended by spec 055, ADRs 0028 and 0030)   |
| [0027](0027-pocket-comms-in-herdr-is-a-native-mod-over-the-typed-client.md)               | Pocket Comms in Herdr is a native mod over the typed client                 | Accepted (amended by spec 062)                       |
| [0028](0028-settings-live-in-the-settings-folder-with-encrypted-secrets.md)               | Settings live in the settings folder, with encrypted secrets                | Accepted (amended by ADR 0031)                       |
| [0029](0029-local-access-with-a-login-link-next-to-tailscale.md)                          | Local access with a login link, next to Tailscale                           | Accepted (amended by ADR 0034)                       |
| [0030](0030-the-memory-core-is-agent-memory-and-personal-life-admin-gets-its-own-app.md)  | The memory core is agent memory, and personal life admin gets its own app   | Accepted                                             |
| [0031](0031-each-planets-forge-comes-from-its-origin-and-is-reached-through-its-cli.md)   | Each planet's forge comes from its origin and is reached through its CLI    | Accepted                                             |
| [0032](0032-pocket-buddies-reach-comms-through-a-home-listener.md)                        | Pocket buddies reach Pocket Comms through a home listener                   | Accepted                                             |
| [0033](0033-a-planet-without-ci-runs-missions-with-its-verify-command-as-the-gate.md)     | A planet without CI runs missions with its verify command as the gate       | Accepted                                             |
| [0034](0034-outside-agents-reach-the-tools-at-mcp-with-a-tool-token.md)                   | Outside agents reach the tools at `/mcp` with a tool token                  | Accepted (amended by ADRs 0035, 0036, 0037 and 0038) |
| [0035](0035-outside-agents-send-missions-once-the-owner-approved.md)                      | Outside agents read open issues and send missions once the owner approved   | Accepted (amended by ADR 0037)                       |
| [0036](0036-a-tool-token-reads-the-status-of-a-planet.md)                                 | A tool token reads the status of a planet                                   | Accepted                                             |
| [0037](0037-outside-agents-change-an-issue-once-the-owner-approved.md)                    | Outside agents read an issue and change it once the owner approved          | Accepted                                             |
| [0038](0038-outside-agents-start-an-issue-in-a-worktree-once-the-owner-approved.md)       | Outside agents start an issue in a worktree once the owner approved         | Accepted                                             |
