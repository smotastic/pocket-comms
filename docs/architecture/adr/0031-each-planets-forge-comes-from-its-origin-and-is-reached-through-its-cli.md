# ADR 0031 — Each planet's forge comes from its origin and is reached through its CLI

- **Status:** Accepted
- **Date:** 2026-12-08
- **Related:** ADR 0018, ADR 0019, ADR 0020, ADR 0022, ADR 0025, ADR 0028 (all amended); spec 067
  (`pocket-comms/067-forge-per-planet` in the flight archive)
- **Approved by:** the owner's grilling of 2026-12-08 ("losely couple from gitea", flight rules,
  section 2)

## TL;DR

A planet's **forge** is the git host of its `origin` remote: Gitea, GitHub or GitLab, also
GitHub Enterprise and a self-hosted GitLab. Pocket Comms finds it from the `origin` URL and
reaches it through the forge's own CLI, `tea`, `gh` or `glab`, as it is logged in on the machine.
It keeps no owner token. The mission bot has one token per forge host, sealed in the settings
folder. The app's one Gitea, its URL and its owner token are gone.

## Context

Until now Pocket Comms supported one forge: the app's Gitea, set by a URL, an owner token, a list
of host names and one mission bot token (ADR 0022, ADR 0028). On another machine the owner's
planets live on GitHub or GitLab, and which one depends on the planet. There every planet stayed
at manual, the issue list stayed empty and the mission bot could not work, because its token, its
identity and its push credentials were Gitea's.

## Options

1. **Keep one forge per instance, and add a GitHub and a GitLab setting.** Simple, but a machine
   whose planets live on two forges still cannot work with both.
2. **One forge per planet, through each host's REST API with tokens in Pocket Comms.** Works, but
   Pocket Comms then keeps the owner's tokens for every host and must ask for each one.
3. **One forge per planet, through the forge's CLI as it is logged in on the machine.** The owner
   logs in once per host with the tool they already use; Pocket Comms keeps no owner token.

## Decision

Option 3.

- **Finding the forge.** The host of a planet's `origin` decides; an ssh alias uses the real host
  that `ssh -G <alias>` names. `github.com` is GitHub and `gitlab.com` is GitLab. Any other host is
  the forge whose CLI has a login for it, in the order `tea`, `gh`, `glab`. A host no CLI knows has
  no supported forge: the planet stays at manual. The answer is kept for at most 5 minutes, and a
  fresh preflight reads it again, so a new login works without a restart.
- **The owner's actions** run through the CLI's `api` command on the host's REST API (`tea api`,
  `gh api --hostname`, `glab api --hostname`) as the CLI is logged in. Every forge operation of
  today works on all three forges: issues, labels, images, pull requests, their diff and files, CI
  runs and commit status. GitLab projects in nested groups use their full path as the owner. GitHub
  has no upload for issue images: the issue links to the image on the Pocket Comms server, which
  keeps every image an issue links to.
- **Preflight's forge check** fails when the planet's CLI is missing or has no login for the host,
  and names the command that fixes it, such as `glab auth login --hostname gitlab.example.com`.
- **The mission bot** has one token per forge host, sealed with the settings key in `secrets.json`
  (`missionBotToken@<host>`, ADR 0028). Each bot action runs as the bot's user of the planet's
  host with that token for one command; a mission's worktree pushes to the planet's own `origin`.
  A host without a bot token has missions and Autopilot refused, and preflight names the host.
  Spec 067 settles each forge's commands.
- **Settings.** `giteaUrl`, `giteaToken`, `giteaHosts` and `missionBotToken` are removed. The first
  start of this release moves the old `missionBotToken` to the host of the old `giteaUrl`, once.

## Consequences

- Every machine that runs Pocket Comms needs the forge CLIs of its planets, installed and logged
  in: `tea login add`, `gh auth login`, `glab auth login`. The home server needs `tea login add`
  before the deploy of this release, or its planets drop to manual until it is done.
- The owner's tokens stay with the CLIs; Pocket Comms keeps only the mission bot's.
- A new forge is a new adapter and a new CLI, not a new setting.
- The API's problems and states name the forge: `no-forge`, `forge-not-reachable`,
  `forge-unavailable`.
- Pocket Comms's own releases and the pocket-cloud deploy stay on the home server's Gitea.
