# The standalone install

Pocket Comms runs on any macOS or Linux machine from one **release tarball**, with every setting
set in the app (spec 044, spec 058,
[ADR 0025](architecture/adr/0025-a-standalone-install-from-a-release-tarball-and-one-configuration-file.md),
[ADR 0028](architecture/adr/0028-settings-live-in-the-settings-folder-with-encrypted-secrets.md),
[ADR 0029](architecture/adr/0029-local-access-with-a-login-link-next-to-tailscale.md)).
Each install is its own **instance**: it shares nothing with another one, such as the home
server's.

## Prerequisites

| What          | Why                                                                                                |
| ------------- | -------------------------------------------------------------------------------------------------- |
| Node.js 26+   | Runs the server and the `pocket-comms` command; the tarball holds no Node.js                       |
| git           | Planets, worktrees and task starts                                                                 |
| hc (or Herdr) | The multiplexer that runs the agents (ADR 0015)                                                    |
| PostgreSQL    | Optional: the logbook's database (ADR 0024); create a database and a user for it                   |
| Tailscale     | Optional: the way in from the phone; without it, only this machine uses the app                    |
| Claude or Pi  | The coding agents the multiplexer starts                                                           |
| tea, gh, glab | The CLIs of your planets' forges (Gitea, GitHub, GitLab), logged in as you; only the ones you need |

## Install

1. Download `pocket-comms-<version>.tar.gz` from the `comms-v<version>` release on the Gitea of
   pocket-comms (the release workflow attaches it), and unpack it:

   ```sh
   tar -xzf pocket-comms-<version>.tar.gz
   ```

2. Install it as a service:

   ```sh
   pocket-comms-<version>/bin/pocket-comms install
   ```

   A first install asks for the server's port (default `4410`) and for the Tailscale login that may
   use the app, such as `you@github`. Leave the login empty to use the app on this machine only.
   `--port <port>` and `--login <login>` answer the questions without a terminal. The answers go
   into the **settings folder**, `~/.config/pocket-comms` (or the folder `COMMS_SETTINGS_DIR`
   names); an existing settings folder is kept as it is.

   The command copies the release to `~/.local/share/pocket-comms/releases/<version>` (or the folder
   `COMMS_INSTALL_DIR` names) and points `current` at it, runs the logbook's migrations, links the
   flight skills into `~/.claude/skills` and `~/.pi/agent/skills`, writes the service, starts it,
   waits up to 60 seconds for the server to answer `403`, and prints a **login link**.
   - **macOS:** a launchd agent, `~/Library/LaunchAgents/dev.pocket-comms.server.plist`, log in
     `~/Library/Logs/pocket-comms/server.log`. Run it in a desktop session of the user, not over SSH
     alone.
   - **Linux:** a systemd user unit, `~/.config/systemd/user/pocket-comms.service`, log in
     `~/.local/state/pocket-comms/server.log`. Run once `loginctl enable-linger $USER`, so the
     service runs without a login and starts at boot.
   - **Behind a corporate proxy:** set `NODE_EXTRA_CA_CERTS` to a PEM file with the proxy's CA
     certificate before you run `install` or `upgrade`, as in
     `export NODE_EXTRA_CA_CERTS=~/certs/corporate.pem`. The command writes it into the service, so
     the server and the brainstorm trust the proxy. A deploy the app starts keeps it too.

3. Open the login link in a browser on this machine. It works once, for 10 minutes, and keeps the
   browser signed in for 30 days. `pocket-comms open` prints a new one.

4. Log in the forge CLIs of your planets as yourself (ADR 0031): `tea login add` for a Gitea,
   `gh auth login` for GitHub (`--hostname <host>` for GitHub Enterprise), `glab auth login` for
   GitLab (`--hostname <host>` for a self-hosted GitLab). Each planet's forge comes from its
   `origin`; Pocket Comms keeps no token of yours.

5. Set the rest in the app, under **Settings**: the mission bot's token per forge host, the flight
   archive, the logbook's database URL, the brainstorm's model and speech. Secrets are kept
   encrypted with the settings key in the settings folder, and the app never shows them again. The
   port and the database URL take effect after the **Restart** button that Settings then shows;
   the other settings, the multiplexer and its sockets too, take effect when you save them. A
   planet whose host no forge CLI has a login for stays at manual, and preflight's forge check
   names the command that fixes it; a planet whose host has no mission bot token gets no missions
   and no Autopilot.

6. Optional: use the app from the phone. Set the Tailscale login in Settings and expose the server on
   the tailnet, once, by hand. **Never use Funnel**: it would put the agents on the internet.

   ```sh
   tailscale serve --bg 4410    # or the port of Settings
   ```

Keep the settings folder in your backups: without its settings key, the secrets must be typed
again. An older `comms.env` (`~/.config/pocket-comms/comms.env`, or the file `COMMS_CONFIG` names)
is read once, when the settings folder is new; after that it can be removed.

The service runs on the `node` and the `PATH` of the shell that ran `install`, so the agents find
git, hc, Claude and Pi there.

## A GitHub or GitLab repository as a planet

1. Log in its forge's CLI: `gh auth login` (or `glab auth login --hostname <host>`).
2. Clone the repository below the projects folder of Settings, such as
   `git clone git@github.com:<owner>/<repo>.git ~/Development/projects/<repo>`.
3. Open the app, open the planets sheet, and tap **Register** beside the repository under
   _Other repositories_. Its page shows its open issues and preflight; the forge check says
   "GitHub as <you>". A GitLab project in nested groups (`group/sub/repo`) works the same way.
4. For missions and Autopilot, set the mission bot's token of its host (such as `github.com`) in
   **Settings → The forge**, then choose the planet's level.
5. Start a task on it. The agent's entries appear in the logbook (_Agents_).

The repository needs no pnpm: a planet declares its own verify command in its planet profile, the
`json mission-control` block of its `AGENTS.md` (ADR 0022).

## A memory core on GitHub or GitLab

A new instance starts with a **local** memory core: to-dos and notes are committed in the state
folder and never pushed, so they work at once (spec 066). Add a remote later as below: an empty
repository gets the local history; a repository with commits is taken only while the local memory
core has no entries. **Local only** in the same form goes back to a local memory core.

The memory core (to-dos and notes) needs no forge CLI. Create an empty repository, and a token that may
push to it only (GitHub: a fine-grained token with Contents: read and write; GitLab: a project
access token with `write_repository` and `read_api`). Open the app, then **Settings** and **Memory
core**, choose the git host, give the clone URL and the token, and tap **Check and save** (spec
056). The token stays in `memory-core.json` in the settings folder, encrypted with the settings key.
`COMMS_MEMORY_CORE` is read once, to copy an older setting on the app's Gitea; it is not needed.

## Upgrade, status and uninstall

```sh
~/.local/share/pocket-comms/current/bin/pocket-comms upgrade pocket-comms-<new version>.tar.gz
~/.local/share/pocket-comms/current/bin/pocket-comms status
~/.local/share/pocket-comms/current/bin/pocket-comms open
~/.local/share/pocket-comms/current/bin/pocket-comms herdr | tar -xz -C ~/.config/herdr-app
~/.local/share/pocket-comms/current/bin/pocket-comms uninstall
```

- `upgrade` runs the new release's migrations first; when they fail, the running release keeps
  running. It then switches `current`, restarts the service and, when the new server does not
  answer, switches back. It keeps the running release and the two before it.
- `status` shows the running version, the service, the server, the settings folder, whether
  Tailscale is on, and `tailscale serve`.
- `open` prints a new login link for a browser on this machine.
- `herdr` hands out the release's Herdr mod ([Pocket Comms in Herdr](herdr.md)).
- `uninstall` removes only the service; the releases, the settings folder, the state folder and the
  database stay.

## The home server deploy

The home server installs the same tarball, through pocket-cloud's `scripts/install-comms.sh`
([its README](https://github.com/smotastic/pocket-cloud/blob/main/native/pocket-comms/README.md)).
pocket-cloud's `.env` holds only what the download needs; every other setting is in the settings
folder.

| `.env` line                  | Meaning                                                          |
| ---------------------------- | ---------------------------------------------------------------- |
| `POCKET_COMMS_VERSION`       | The release tag to run, `comms-vX.Y.Z`                           |
| `POCKET_COMMS_RELEASES`      | The repository page on Gitea whose releases carry the tarballs   |
| `POCKET_COMMS_RELEASE_TOKEN` | A Gitea token with `read:repository` only, for the download      |
| `POCKET_COMMS_DB_PASSWORD`   | Optional: the logbook's database (stack `stacks/pocket-comms`)   |
| `COMMS_*`                    | Read once, by the first install, when the settings folder is new |

A deploy runs in this order:

1. A `comms-v` tag is pushed: by Mission Control after a mission's merge (ADR 0020), or by hand.
2. The release workflow builds the tarball and attaches it to the release.
3. `scripts/deploy.sh pocket-comms X.Y.Z` pins `POCKET_COMMS_VERSION` and runs
   `install-comms.sh update`.
4. `install-comms.sh` waits up to 20 minutes for the tarball, downloads it with the token, and runs
   `pocket-comms install` on a new machine, else `pocket-comms upgrade` (above).
5. `deploy.sh` checks the server (`403` on `127.0.0.1` counts as healthy). When the check fails, it
   deploys the previous version again.

To roll back by hand, set `POCKET_COMMS_VERSION` to the older tag and run
`scripts/install-comms.sh update`. Only tags from `comms-v0.34.1` on have a tarball that this flow
can install.

**The release with ADR 0031 (spec 067) needs `tea` logged in first.** The forge comes from each
planet's `origin` and is read through `tea`, as the service's user is logged in; the Gitea URL and
token of the settings are gone. Before you deploy that release on the home server, check that
`tea logins list` there shows a login for the Gitea's host (`localhost`). When it does not, run
`tea login add --name local --url http://localhost:3000 --token <your token>`; until then its
planets stay at manual. The old mission bot token moves to the host `localhost` by itself.

**An upgrade runs the old release's command.** `install-comms.sh` calls the `pocket-comms` command
of the running release, so a new upgrade step (such as connecting the agents) runs only from the
next release on. To run it at once, run `scripts/install-comms.sh update` again with the same
version: the new release then upgrades to itself.

## The agents' hooks

`pocket-comms install` and `upgrade` connect the agents to Pocket Comms, through `current`, so a
later upgrade needs no change (`packages/comms/AGENTS.md` has the details):

- **Claude Code**, when `claude` is on the `PATH`: the release's local plugin `pocket-comms`
  (`claude plugin marketplace add …/current/claude-plugin`, then `claude plugin install
pocket-comms@pocket-comms`). Nothing leaves the machine. Hook entries for `claude-hook.js` that
  were added to `~/.claude/settings.json` by hand are removed, with a copy in
  `settings.json.bak-pocket-comms`, so no event reaches Pocket Comms twice.
- **Pi**, when `pi` is on the `PATH`: the link `~/.pi/agent/extensions/comms-session.js` to
  `current/dist/pi-extension.js`.

`--no-agent-hooks` skips both. `uninstall` removes the plugin, its marketplace and the Pi link.

The hook and the extension read `COMMS_STATE_DIR` from the agents' own environment. Keep the
default `~/.pocket-comms`, or export the same value to the agents. The comms skills find the server
on its own machine through the local access token in the settings folder, so they need no
Tailscale there.
