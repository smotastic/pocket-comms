# The standalone install

Pocket Comms runs on any macOS or Linux machine from one **release tarball**, with every setting
set in the app (spec 044, spec 058,
[ADR 0025](architecture/adr/0025-a-standalone-install-from-a-release-tarball-and-one-configuration-file.md),
[ADR 0028](architecture/adr/0028-settings-live-in-the-settings-folder-with-encrypted-secrets.md),
[ADR 0029](architecture/adr/0029-local-access-with-a-login-link-next-to-tailscale.md)).
Each install is its own **instance**: it shares nothing with another one, such as the home
server's.

## Prerequisites

| What          | Why                                                                              |
| ------------- | -------------------------------------------------------------------------------- |
| Node.js 26+   | Runs the server and the `pocket-comms` command; the tarball holds no Node.js     |
| git           | Planets, worktrees and task starts                                               |
| hc (or Herdr) | The multiplexer that runs the agents (ADR 0015)                                  |
| PostgreSQL    | Optional: the logbook's database (ADR 0024); create a database and a user for it |
| Tailscale     | Optional: the way in from the phone; without it, only this machine uses the app  |
| Claude or Pi  | The coding agents the multiplexer starts                                         |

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

3. Open the login link in a browser on this machine. It works once, for 10 minutes, and keeps the
   browser signed in for 30 days. `pocket-comms open` prints a new one.

4. Set the rest in the app, under **Settings**: the forge (a Gitea URL and its tokens), the flight
   archive, the logbook's database URL, the brainstorm's model and speech. Secrets are kept
   encrypted with the settings key in the settings folder, and the app never shows them again. The
   port, the database URL, the multiplexer and the sockets take effect after the **Restart** button
   that Settings then shows. Without a Gitea URL the instance has no forge: every planet stays at
   manual, with no missions and no Autopilot.

5. Optional: use the app from the phone. Set the Tailscale login in Settings and expose the server on
   the tailnet, once, by hand. **Never use Funnel**: it would put the agents on the internet.

   ```sh
   tailscale serve --bg 4410    # or the port of Settings
   ```

Keep the settings folder in your backups: without its settings key, the secrets must be typed
again. An older `comms.env` (`~/.config/pocket-comms/comms.env`, or the file `COMMS_CONFIG` names)
is read once, when the settings folder is new; after that it can be removed.

The service runs on the `node` and the `PATH` of the shell that ran `install`, so the agents find
git, hc, Claude and Pi there.

## A GitHub repository as a manual planet

1. Clone the repository below the projects folder of Settings, such as
   `git clone git@github.com:<owner>/<repo>.git ~/Development/projects/<repo>`.
2. Open the app, open the planets sheet, and tap **Register** beside the repository under
   _Other repositories_. Its forge is not supported, so it stays at **manual**: task starts,
   agents, conversations, the flight archive and the logbook work; missions and Autopilot do not.
3. Start a task on it. The agent's entries appear in the logbook (_Agents_).

The repository needs no pnpm: a planet declares its own verify command in its planet profile, the
`json mission-control` block of its `AGENTS.md` (ADR 0022).

## A memory core on GitHub or GitLab

The memory core (to-dos and notes) needs no Gitea. Create an empty repository, and a token that may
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
