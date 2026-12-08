# Pocket Comms in Herdr

Pocket Comms shows inside the Herdr desktop app as a column next to its terminals (spec 057,
ADR 0027). It is a second client of the comms API, next to the phone app, built from
`apps/comms-herdr`. Herdr mods cannot show a web view, so it is a native Herdr mod. Its header has
two rows: the neon sign and Hide, then the tabs BRAINSTORM, PLANETS, MISSIONS and LOG.

- **Brainstorm:** Pi's messages, your messages, the tools Pi used and the proposals. Send a
  message, accept or discard a proposal (or accept it and send the issue on a mission in Pi's
  suggested lane), and start a new brainstorm. While Pi answers, the tab says so; each of Pi's
  messages shows once it is stored.
- **Planets:** the registered planets as a list. Click a planet to open it and see its open
  issues; click it again to collapse it. Click an issue to open its start panel: type notes and
  choose **Start Claude now** (a new worktree on the issue's branch, Claude starts at once with the
  notes), or **Queue as hop** / **Queue as full flight** (the mission waits for Mission Control;
  notes go only with Start now). An issue on the running mission or in the queue shows that
  mission instead.
  Each planet's header shows a preflight dot (green go, red no-go), "N running" and "N queued", and
  **Details**, which opens the planet dialog: preflight with each check and its reason, the
  autonomy level with its control (manual, missions, autopilot), the deploy checks and apps, the
  planet's missions, its agents and its open issues with the start panel. Esc or Close shuts it.
  **+ Task** on a planet's header, or in its planet dialog, opens the **New task** dialog of that
  planet, as the web app's New task: type the task (its first line is the title), check the
  branch (made from the task until you edit it), choose Claude, Pi or No agent and the model, and
  press **Create**. "What happens" says what Create does. A field Pocket Comms refuses shows its
  reason under it. After Create the dialog shows the branch, the worktree and whether the agent
  got the task; **Go to it** shows the new space in Herdr. Images cannot go with the task here.
- **Missions:** Mission Control: the running mission, the queue in its order and the newest 10 of
  the mission log, with Remove, Resume, Abort, Deploy and Resume planet where the web app offers
  them. Each asks for a confirmation first.
- **Log:** the logbook, newest first, read again every 15 seconds. Choose one kind and one planet
  with the chips; **Older** loads the next 50.

The layout also puts a hero in the sidebar, under Herdr's bar: the Relay Station antenna and the
web app's "Agents · N running" and "N need you". Each working agent lights one magenta beacon and
each agent that needs you a yellow one, up to five; with no agents the station rests. The hero
reads Herdr's own agent list, so it needs no server.

Under the hero, the **Current work** line shows the current work of the agent in the focused
terminal (spec 068): its issue's number and title, then a chip for each of up to two of its attached
pull requests, colored by state (cyan open, green merged, red closed), and "+N" for the others. The
issue is the one of the agent's mission, else the one whose number the worktree's branch carries
(`<type>/<number>-<description>`); its tooltip says which. Click the issue or a chip to open its
page in the browser. The line says "No issue" or "The focused terminal runs no agent" when there is
nothing to show. It asks Pocket Comms at once when the focus moves to another agent and every 30
seconds, not while the Herdr window is hidden. When Pocket Comms cannot be reached, it keeps what it
showed and adds a yellow "!" whose tooltip says why. An agent of the server shown in a Herdr window
on another computer (`<machine>/<id>`) works too.

## Sessions and resume

The layout brings three more mods from the same build:

- **pocket-sessions** is the sidebar's list, in place of Herdr's own spaces list, under the title
  Sessions. Each Herdr space has a colored avatar. A space on a worktree shows under the space of
  its main checkout. After the name, the list shows git only when it is unusual: the git
  repository's name, a branch other than master or main, and the commits ahead (↑) or behind (↓).
  A space with more than one tab lists its tabs under it; its chevron folds them. Hover a space
  for **+**, a new tab in it. Click to switch, right-click for its menu, drag to reorder. With
  other machines connected, each machine gets a header.
- **pocket-agents** is the sidebar's agents list, in place of Herdr's own. The icon in its header
  switches between two views. **Priority** has the sections Needs you, Done, Working and Idle.
  **Grouped by repo** puts the agents of all worktrees of one git repository in one group, named
  after the repository; Herdr's own list makes one group per space. Each row names its space,
  which is the worktree. Pinned agents come first, sub-agents show as a tree under their parent,
  and each group folds.
- **pocket-resume** shows nothing. While Claude Code runs in a terminal of a space, the mod keeps
  Claude Code's session id. After a reboot, a logout or a herdr-core restart, a lost terminal comes
  back as a new shell; the mod then types `cd <folder> && claude --resume <id>` into it, with the
  permission and model flags of the first command, and tells you in a notification. It looks only
  at terminals on this computer. When you quit Claude Code yourself, it forgets the id.

Only one copy of pocket-resume acts at a time. If one of your own layouts has another resume mod,
do not show both layouts at once.

The column reads Pocket Comms every 2 seconds while Pi answers and every 15 seconds otherwise,
and not while the Herdr window is hidden. A call that takes longer than 20 seconds shows that
Pocket Comms did not answer in time.

## Install it on your Mac

The Mac must be on the owner's tailnet: the mod calls the instance at its tailnet address, and
your Tailscale login is the access check, as on the phone.

On the Mac, with the host that runs Pocket Comms from its release as `<host>`:

```sh
ssh <host> "zsh -lc '~/.local/share/pocket-comms/current/bin/pocket-comms herdr'" | tar -xz -C ~/.config/herdr-app
```

The login shell (`zsh -lc`) is needed: a plain `ssh <host> '<command>'` does not read
`~/.zprofile`, so it finds no Node.js from Homebrew ("Node.js is not on the PATH").

`pocket-comms herdr` (ADR 0027) writes the mods of the running release as a gzipped tar to stdout:
`mods/pocket-comms/`, `mods/pocket-sessions/`, `mods/pocket-agents/`, `mods/pocket-resume/`,
`layouts/pocket-comms.json`, `themes/pocket-neon.json` and `backgrounds/pocket-comms/`. The layout's `server` prop is, in this order, `--server <url>`, or the
host's tailnet name when a Tailscale login is set in Settings. When Herdr runs on the same machine
as the server, write the files directly with `pocket-comms herdr --to ~/.config/herdr-app`; without
Tailscale the layout then names `http://127.0.0.1:<port>` with the local access token, and the file
is readable by its owner only. A deploy does not change the mod on the Mac: run the command again
after a release. Herdr reloads the files as they land.

To try an unreleased mod from a checkout (such as a pull request's worktree), use the
development build instead:

```sh
ssh <host> "zsh -lc 'cd <checkout> && pnpm --silent herdr:pack'" | tar -xz -C ~/.config/herdr-app
```

It needs the login shell for the same reason: without it, `pnpm` is not on the PATH. `herdr:pack`
uses the same address rules, with
`COMMS_URL` for `--server`; `COMMS_TOKEN` adds a local access token.

Then choose the **pocket-comms** layout in Herdr (the command palette's layout switch, or the
settings). To go back, choose your own layout again; `ctrl-alt-shift-escape` always returns to
Herdr's `main` layout.

To update, run the same command again. To remove it, delete those paths in
`~/.config/herdr-app`.

## Scenes

**Scene** in the column's header opens the backgrounds of the pocket-comms layout: **City** and
**Station window**. A click sets the background at once. The mod keeps the choice and sets it
again after a new install. The terminal panes are 80 % opaque, so the scene shows through them a
little.

## Hide and show the column

**Hide** in the column's header hides it, and **Cmd+Shift+H** hides and shows it while the
pocket-comms layout shows. The command palette's **Show or hide Pocket Comms** does the same. The
mod adds the key to the `layout:pocket-comms` section of `~/.config/herdr-app/keys.json` when it
first starts, only when `cmd-shift-h` is free there; it never replaces a key of yours (the binding
is also in `mods/pocket-comms/keys.json`). All of them name the layout block `comms`: in a layout
of your own, give the column's block that id.

## Check it

- `pnpm nx run comms-herdr:build`, then
  `herdr-app check apps/comms-herdr/dist/herdr-app/mods/<mod>` for `pocket-comms`,
  `pocket-sessions`, `pocket-agents` and `pocket-resume` on a machine with Herdr. A
  check draws the whole column with an example address and reads nothing.
- In the running app, `herdr-app status` shows a mod or layout error, and
  `herdr-app shot /tmp/comms.png` saves what the window shows.
- "Pocket Comms cannot be reached" names the address the layout gave: check the `server` prop and
  that the Mac is on the tailnet. "Log in to the tailnet as the owner" means the server got a
  login it does not allow.
