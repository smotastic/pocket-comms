# The standalone install

Pocket Comms runs on any macOS or Linux machine from one **release tarball** and one
**configuration file** (spec 044, [ADR 0025](architecture/adr/0025-a-standalone-install-from-a-release-tarball-and-one-configuration-file.md)).
Each install is its own **instance**: it shares nothing with another one, such as the home
server's.

## Prerequisites

| What          | Why                                                                                            |
| ------------- | ---------------------------------------------------------------------------------------------- |
| Node.js 26+   | Runs the server and the `pocket-comms` command; the tarball holds no Node.js                   |
| git           | Planets, worktrees and task starts                                                             |
| hc (or Herdr) | The multiplexer that runs the agents (ADR 0015)                                                |
| PostgreSQL    | The logbook's database (ADR 0024): create a database and a user for it; the install never does |
| Tailscale     | The only way in: `tailscale serve` adds the login header the server checks                     |
| Claude or Pi  | The coding agents the multiplexer starts                                                       |

## Install

1. Download `pocket-comms-<version>.tar.gz` from the `comms-v<version>` release on the Gitea of
   pocket-comms (the release workflow attaches it), and unpack it:

   ```sh
   tar -xzf pocket-comms-<version>.tar.gz
   ```

2. Write the configuration file. Start from the template, set at least `COMMS_ALLOWED_LOGIN`, and
   keep the file private:

   ```sh
   mkdir -p ~/.config/pocket-comms
   cp pocket-comms-<version>/comms.env.example ~/.config/pocket-comms/comms.env
   chmod 600 ~/.config/pocket-comms/comms.env
   ```

   One `KEY=value` per line, with the names of [the settings table](../README.md). A `#` starts a
   comment only at the start of a line, and `~` is not expanded. Without `COMMS_GITEA_URL` the
   instance has no forge: every planet stays at manual, with no missions and no Autopilot. Set
   `COMMS_CONFIG` to use another file.

3. Install it as a service:

   ```sh
   pocket-comms-<version>/bin/pocket-comms install
   ```

   It copies the release to `~/.local/share/pocket-comms/releases/<version>` (or the folder
   `COMMS_INSTALL_DIR` names) and points `current` at it, runs the logbook's migrations, links the
   flight skills into `~/.claude/skills` and `~/.pi/agent/skills`, writes the service, starts it,
   and waits up to 60 seconds for the server to answer `403`.
   - **macOS:** a launchd agent, `~/Library/LaunchAgents/dev.pocket-comms.server.plist`, log in
     `~/Library/Logs/pocket-comms/server.log`. Run it in a desktop session of the user, not over SSH
     alone.
   - **Linux:** a systemd user unit, `~/.config/systemd/user/pocket-comms.service`, log in
     `~/.local/state/pocket-comms/server.log`. Run once `loginctl enable-linger $USER`, so the
     service runs without a login and starts at boot.

4. Expose it on the tailnet, once, by hand. **Never use Funnel**: it would put the agents on the
   internet.

   ```sh
   tailscale serve --bg 4410    # or the COMMS_PORT of the file
   ```

The service runs on the `node` and the `PATH` of the shell that ran `install`, so the agents find
git, hc, Claude and Pi there.

## A GitHub repository as a manual planet

1. Clone the repository below `COMMS_PROJECTS_ROOT`, such as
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
056). The token stays in `memory-core.json` in the state folder, readable by the service's user only.
`COMMS_MEMORY_CORE` is read once, to copy an older setting on the app's Gitea; it is not needed.

## Upgrade, status and uninstall

```sh
~/.local/share/pocket-comms/current/bin/pocket-comms upgrade pocket-comms-<new version>.tar.gz
~/.local/share/pocket-comms/current/bin/pocket-comms status
~/.local/share/pocket-comms/current/bin/pocket-comms uninstall
```

- `upgrade` runs the new release's migrations first; when they fail, the running release keeps
  running. It then switches `current`, restarts the service and, when the new server does not
  answer, switches back. It keeps the running release and the two before it.
- `status` shows the running version, the service, the server, the configuration file and
  `tailscale serve`.
- `uninstall` removes only the service; the releases, the configuration file, the state folder
  and the database stay.

## The agents' hooks

Once per machine, connect the agents to Pocket Comms through `current`, so an upgrade needs no
change (`packages/comms/AGENTS.md` has the details):

- **Claude:** in `~/.claude/settings.json`, add hooks for `PreToolUse` and `PostToolUse` with the
  matcher `AskUserQuestion`, and for `Stop`, `UserPromptSubmit` and `SessionStart`, each with the
  command `node ~/.local/share/pocket-comms/current/dist/claude-hook.js`.
- **Pi with hc:**
  `ln -s ~/.local/share/pocket-comms/current/dist/pi-extension.js ~/.pi/agent/extensions/comms-session.js`.

The hook and the extension read `COMMS_STATE_DIR` from the agents' own environment, not from the
configuration file. Keep the default `~/.pocket-comms`, or export the same value to the agents.
