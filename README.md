# pocket-comms

A phone web app to **read and drive the Herdr coding agents** on the home server, over Tailscale.
It lists every live agent, shows a Claude or Pi agent's conversation as a chat, shows any agent's
screen, sends prompts and key presses, starts new tasks in fresh Herdr worktrees, and lists each
planet's open Gitea issues with "Implement with Claude" and "Close" actions. Install it to the
iPhone home screen, and it pushes a notification when an agent needs you or is done. It complements the Moshi terminal
app, which keeps approvals and the raw terminal.

The behaviour is spec 004, for new tasks spec 005, for Gitea issues specs 006 and 010, for the
overview specs 007 and 012, and for notifications spec 018; the approved look is spec 004's
mockup (`pocket-comms/004-pocket-comms-v1/mockup.html`). Specs, plans and tasks live under
`pocket-comms/` in the instance's flight archive (ADR 0023), not in this repository.

## Run it

Requires Node.js 26+, pnpm 11+, a running [Herdr](https://github.com/ogulcancelik/herdr) and, to
reach it from the phone, Tailscale.

```bash
pnpm install
pnpm start        # builds the web app and serves app + API on http://127.0.0.1:4410
pnpm dev          # development: API on 127.0.0.1:4410, web app with hot reload on 127.0.0.1:4200
pnpm dev:down     # stops the logbook's local PostgreSQL that `pnpm dev` starts in Docker
```

Both use the settings folder `tmp/comms-dev-settings` of the repository, which their first start
fills once with the allowed login `smotastic@` and the local Gitea `http://localhost:3000`, and
listen on `127.0.0.1` only. The server refuses every request without access with `403`: the
allowed `Tailscale-User-Login` header, a login cookie, or the local access token (ADR 0029). Open
the production server through `tailscale serve` (below), or on the machine itself with a login link
(`pocket-comms open`). The development web server passes each request on with the development
server's local access token, so `http://127.0.0.1:4200` works in a local browser.

The settings live in the **settings folder**, `~/.config/pocket-comms` or the folder
`COMMS_SETTINGS_DIR` names, and the owner sets them in the app under **Settings** (ADR 0028). Its
secrets are encrypted with the settings key in the same folder; the app shows only whether a secret
is set. When the folder has no settings file yet, the server copies each setting once from the
environment, else from `comms.env`, under the names of the table; after that it reads neither and
logs which names can be removed. To run Pocket Comms on another machine, see
[the standalone install](docs/standalone-install.md). To use it inside the Herdr desktop app, see
[Pocket Comms in Herdr](docs/herdr.md).

| Setting (Settings group)                | Import name                       | Default                                          | Meaning                                                                                                                                                                                  |
| --------------------------------------- | --------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Port (Access)                           | `COMMS_PORT`                      | `4410`                                           | The server's port on `127.0.0.1`; needs a restart                                                                                                                                        |
| Tailscale login (Access)                | `COMMS_ALLOWED_LOGIN`             | none                                             | The Tailscale login that may use the app; a value ending in `@` allows that user with any provider; without it only this machine gets in                                                 |
| Multiplexer (The machine)               | `COMMS_MULTIPLEXER`               | `herdr`                                          | The program that runs the agents: `herdr` (the Herdr TUI) or `hc` (herdr-core)                                                                                                           |
| Herdr's socket (The machine)            | `HERDR_SOCKET_PATH`               | `~/.config/herdr/herdr.sock`                     | Herdr's API socket                                                                                                                                                                       |
| hc's socket (The machine)               | `HC_SOCKET`                       | `~/.local/state/herdr-core/default/default.sock` | hc's socket                                                                                                                                                                              |
| Projects folder (The machine)           | `COMMS_PROJECTS_ROOT`             | `~/Development/projects`                         | The folder whose git repositories (direct children) a new task can start in                                                                                                              |
| Worktrees folder (The machine)          | `COMMS_WORKTREES_DIR`             | `~/.herdr/worktrees`                             | Where a new task's worktree goes, as `<planet>/<branch with - for />`                                                                                                                    |
| Agent arguments (The machine)           | `COMMS_AGENT_ARGS`                | empty                                            | Extra arguments for every agent a new task starts, split on spaces                                                                                                                       |
| Gitea URL (The forge)                   | `COMMS_GITEA_URL`                 | none                                             | The Gitea whose issues the app reads; without it the instance has no forge and every planet stays at manual                                                                              |
| Gitea token (The forge, secret)         | `COMMS_GITEA_TOKEN`               | none                                             | A Gitea token with `write:issue` and `read:repository`; without it the issue lists say so                                                                                                |
| Mission bot tokens (The forge, secrets) | `COMMS_MISSION_GITEA_TOKEN` (old) | none                                             | One token of the mission bot per forge host, set in the app; without the token of a planet's host no mission is sent there. The old single token moves once to the host of the Gitea URL |
| Gitea host names (The forge)            | `COMMS_GITEA_HOSTS`               | `gitea`                                          | Further host names (such as SSH aliases) of that Gitea in git remotes, comma-separated                                                                                                   |
| Left out of the seed (The forge)        | `COMMS_SEED_EXCLUDE`              | none                                             | Repositories the one-time seed of the planets leaves out, comma-separated                                                                                                                |
| Flight archive URL                      | `COMMS_FLIGHT_ARCHIVE`            | none                                             | The git URL of the instance's flight archive                                                                                                                                             |
| Database URL (Logbook, secret)          | `COMMS_DATABASE_URL`              | none                                             | The logbook's PostgreSQL database; without it the logbook is not set up; needs a restart                                                                                                 |
| Provider (Brainstorm)                   | `COMMS_BRAINSTORM_PROVIDER`       | none                                             | The brainstorm's model provider, such as `openai`                                                                                                                                        |
| Model (Brainstorm)                      | `COMMS_BRAINSTORM_MODEL`          | none                                             | The brainstorm's model, such as `gpt-6-luna`                                                                                                                                             |
| API key (Brainstorm, secret)            | `COMMS_BRAINSTORM_API_KEY`        | none                                             | An API key for that provider; without it the server uses your Pi login                                                                                                                   |
| Thinking (Brainstorm)                   | `COMMS_BRAINSTORM_THINKING`       | `off`                                            | `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`                                                                                                                              |
| Pi's credential file (Brainstorm)       | `COMMS_BRAINSTORM_PI_AUTH_FILE`   | `~/.pi/agent/auth.json`                          | Pi's credential file; `PI_CODING_AGENT_DIR` moves its folder as it does for Pi                                                                                                           |
| Speech URL (Voice)                      | `COMMS_SPEECH_URL`                | none                                             | The API base of an OpenAI-compatible speech-to-text service, such as `http://localhost:4430/v1`; with the speech model, or voice is off                                                  |
| Speech model (Voice)                    | `COMMS_SPEECH_MODEL`              | none                                             | The model that service transcribes with, such as `Systran/faster-whisper-small`                                                                                                          |

A setting marked "needs a restart" takes effect after the **Restart** button that Settings shows,
when a service manager runs the server; every other setting takes effect at once. The memory core
is set in its own section of Settings; `COMMS_MEMORY_CORE` is read only once, to copy an older
setting.

These stay in the environment, for the install and for development:

| Variable               | Default                            | Meaning                                                                                                      |
| ---------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `COMMS_SETTINGS_DIR`   | `~/.config/pocket-comms`           | The settings folder                                                                                          |
| `COMMS_STATE_DIR`      | `~/.pocket-comms`                  | `brainstorm.json`, images (`images/`, 30 days), push devices (`push/`), planets, missions and the other data |
| `COMMS_WEB_DIST`       | set by `pnpm start`                | The built web app the server serves; without it the server serves only the API                               |
| `COMMS_DEPLOY_SCRIPT`  | none                               | pocket-cloud's deploy script; without it deploys are off                                                     |
| `COMMS_SERVICE`        | set by the service                 | A service manager runs the server, so Settings can restart it                                                |
| `COMMS_CONFIG`         | `~/.config/pocket-comms/comms.env` | The older configuration file, read only by the one-time import                                               |
| `OTEL_EXPORTER_OTLP_*` | off                                | Traces, metrics and logs over OTLP (ADR 0010)                                                                |
| `NODE_EXTRA_CA_CERTS`  | none                               | A PEM file of extra CA certificates, such as a corporate proxy's; install and upgrade keep it in the service |

The Gitea token is a secret: set it in Settings, where it is kept encrypted. Create it in Gitea under
**Settings → Applications → Manage Access Tokens** with the scopes `write:issue` and
`read:repository`. The app reads with `GET`; it writes only the `PATCH` that closes an issue, the
`POST` that creates one you approved in the brainstorm, and the `POST`s that mark an issue you
start with Implement with Claude as `status/in-progress` (creating that label in the repository the
first time). It never removes a label. A token with `read:issue` still lists the issues, but
closing, creating or marking one then fails; a failed mark leaves the started agent running.

The brainstorm (the bulb in the top bar, or More in a conversation) runs Pi inside the server. Sign
in with Pi once (`pi`, then `/login`) and set the provider and the model in Settings, for example
`openai` and `gpt-6-luna`. Pi only reads the
planet list, a planet's open issues and its `README.md` and `AGENTS.md`; an issue is created only
when you tap **Create issue** on its proposal.

Notifications are switched on per device at the bottom of the planets sheet. On the iPhone that
works only in the app added to the home screen (iOS 16.4 or later); Safari alone offers no Web Push.
The server makes its push key pair itself in the state folder's `push/` and sends a notification when
an agent has been blocked, or done without you looking, for 10 seconds. Keep that folder: new keys
would end every device's subscription.

The API is documented at `/docs` (the OpenAPI document at `/docs/openapi.json`), behind the same
access check.

## Open it on the phone with `tailscale serve`

`tailscale serve` gives the server an HTTPS address on the tailnet and adds the caller's
`Tailscale-User-Login` header. With `pnpm start` running:

```bash
tailscale serve --bg 4410     # https://<machine>.<tailnet>.ts.net/ → http://127.0.0.1:4410
tailscale serve status        # shows the address
tailscale serve reset         # stops serving
```

On the iPhone, open the address in Safari, then **Share → Add to Home Screen**. The app opens full
screen and dark. The app never changes the machine's Tailscale or launchd configuration; to keep
the server running after a log-out, add a launch agent for `pnpm start` yourself.

## What it does

- **Overview (`/`):** Needs you first (blocked agents and done agents not yet seen), then
  Everything else: every other agent in one list, ordered by planet, with a filter for one
  planet (agents without a planet fall under Other). Each row shows the agent's status, planet,
  title and time since the last change. Live.
- **Conversation (`/agents/<name>`):** a Claude or Pi agent's conversation as a chat, live;
  Chat | Screen switches to its coloured screen. Other agent kinds show only the screen.
- **Prompts and keys:** the composer sends a prompt (Enter sends, Shift+Enter is a new line). While
  the agent is blocked, an approval panel with its screen and the keys `1 2 3 ↑ ↓ Enter Esc`
  replaces the composer; Ctrl-C sends only after a long press.
- **New task (on a planet in the planets sheet, or its page):** pick a planet, describe the task
  and check the branch (it is suggested from the task, `feat/…` or `fix/…`). The server fetches
  `origin`, creates a Herdr worktree from the default remote branch with the task's first line as
  its label, and, if asked, starts a Claude or Pi agent there and sends it the task. An agent that
  shows a dialog first gets nothing; answer it in its conversation, then send the task. Removing
  worktrees stays on the desktop.
- **Planets and preflight (spec 034):** a planet is a repository below `COMMS_PROJECTS_ROOT` that
  you registered; the first start registers the ones on the app's Gitea, except pocket-cloud and
  pocket-mission (`planets.json` in the state folder). The planets sheet registers the other
  repositories; a planet's page shows its preflight (go or no-go, each check with its reason), its
  autonomy level and Unregister.
- **Planets and issues (Planets on the overview):** each planet's open Gitea issues (its
  `origin` names the repository), the most recently updated first, with labels, age, a link to
  Gitea and the agents working on each issue (worktrees on a `<type>/<number>-…` branch).
  **Implement with Claude** asks for the branch (suggested as `feat/<number>-<title>`), then starts
  a New task with a Claude agent and the issue, ending in a `Closes #<number>` line, as its first
  prompt. **Close** asks first, warns about agents still on the issue (it leaves them running),
  then closes the issue in Gitea. The app never deletes issues and writes nothing else to Gitea.
- **Activity (`/activity`, from the planets sheet):** what happened across the agents in the last
  24 hours, newest first: new and gone agents, agents that started working, need you or finished,
  and the prompts (their first line) and keys you sent from the app. The server records it while
  it runs, whether or not the app is open, in the logbook, and shows the newest 100 events. An
  event opens its agent's conversation, or its planet when the agent is gone.
- **Logbook (`/logbook`, from Mission Control and Activity, ADR 0024):** the durable record, kept
  forever, of planets registered and unregistered and their autonomy levels, preflight turning go
  or no-go (checked every 5 minutes and after every merge), every mission state, release, deploy,
  pause and resume, Autopilot's windows, verdicts, budget and stops, and the agents' task starts,
  statuses, prompts and answers. Newest first, page by page, filtered by planet and kind. It lives
  in PostgreSQL (the database URL in Settings); run `node apps/comms-server/dist/migrate.js` before
  the server starts.
- **To-dos and alerts (spec 051, ADR 0026):** with a memory core set, `POST /api/v1/memory/alerts`
  takes Alertmanager and Grafana webhooks and writes one to-do per alert firing, as Markdown, into
  the memory core, and a new one notifies you. The overview shows the open to-dos; a to-do's page
  has **Investigate**, which starts a new task on the alert's planet (`chore/investigate-<id>`)
  whose agent diagnoses only and sends its diagnosis back into the to-do, and **Mark done**.
- **The memory core's git host (spec 056):** Settings has a **Memory core** section. Choose the
  git host (Gitea, GitHub or GitLab, also self-hosted), the repository's clone URL and a token, or
  the mission bot on the app's Gitea. Pocket Comms checks the token's user, the repository and the
  right to push before it keeps the setting in `memory-core.json` in the state folder (mode 600).
  The commits are by the token's user. An empty new repository gets the current history; one with
  commits keeps its own entries. The token never leaves the server: git gets it per command, and
  no answer or log line holds it.
- **The overview's menu (spec 053):** the app bar keeps only Brainstorm and Planets. **Menu**
  (with the count of new missions) opens a drawer with Mission Control, Memory core (open
  to-dos), Logbook and Settings.
- **The memory core screen (spec 052):** **Memory core** in the overview's menu opens `/memory`
  at any time, with three tabs: **Changes** (the entries the latest 50 commits changed),
  **To-dos** (one row per alert, open and done, with **closed by itself** and **fired N×**,
  filtered by state and planet) and **Notes** (search, and one note with its Markdown and wiki
  links). It only reads, through `GET /api/v1/memory/...`.
- **Notes agents keep (spec 055):** agents read the notes for their planet before they work and
  keep what they learn as notes in the memory core (the `comms-notes` skill and a flight rule):
  gotchas, incident causes, your preferences, environment facts, tool learnings, research and
  decisions. The brainstorm searches, reads, writes and deletes notes too. A note has a summary,
  a planet (or none) and an updated time; `GET /api/v1/memory/notes` filters by `planet`, `tag`
  and `q`, and `POST`, `PUT` and `DELETE` write them. Every memory core endpoint lives under
  `/api/v1/memory`.
- Nothing in the app moves the Herdr focus on the desktop. The "seen" state lives in server memory.

## The pocket buddy

`apps/buddy` is a small program that captures ideas by voice into the brainstorm: hold the
button, speak, let go, and the transcription lands in the brainstorm as your message; the screen
shows the start of Pi's answer, and an issue proposal can be created or discarded from it. For now
it runs on a Mac, with the keyboard as the button, the microphone through `ffmpeg` and the
terminal as the screen; pocket hardware follows.

```sh
brew install ffmpeg                                   # once
ffmpeg -f avfoundation -list_devices true -i ""       # find the microphone's audio index
BUDDY_COMMS_URL=https://<machine>.<tailnet>.ts.net pnpm nx run buddy:start
# the same without Nx in between, such as when Nx's terminal UI is on (NX_TUI=true):
pnpm nx run buddy:build && BUDDY_COMMS_URL=https://<machine>.<tailnet>.ts.net node apps/buddy/dist/main.js
```

| Setting              | Default           | Meaning                                                                            |
| -------------------- | ----------------- | ---------------------------------------------------------------------------------- |
| `BUDDY_COMMS_URL`    | none (required)   | The tailnet address of comms; the machine must be logged in as you                 |
| `BUDDY_COMMS_TOKEN`  | none              | The local access token of comms, for comms on the same machine without Tailscale   |
| `BUDDY_HOME`         | `~/.pocket-buddy` | Where the outbox (`outbox/`) keeps voice messages until they are in the brainstorm |
| `BUDDY_AUDIO_DEVICE` | `0`               | The AVFoundation audio index of the microphone                                     |

Space starts a voice message and space again sends it (a terminal cannot tell when a key is let
go; after a voice message ended by itself at two minutes, the next space starts a new one);
`y` creates the proposed issue, `n` discards it, Ctrl+C quits. The first voice message makes macOS
ask for the terminal's microphone access. Voice messages wait in the outbox while comms cannot be
reached or Pi is answering, and are sent in order afterwards, also after a restart.

## Structure

```text
packages/comms/        the service: domain, application, infrastructure (Herdr socket, session
                       files), contract (the HttpApi) and api (handlers, identity guard, web route)
apps/comms-server/     composition root and the committed OpenAPI document
apps/comms-web/        React + Vite web app (TanStack Router and Query); its look and components
                       come from the shared design package @smotastic/pocket-design (ADR 0009)
apps/buddy/            the pocket buddy: a voice client of the brainstorm (type:device)
docs/                  ADRs and conventions; tools/ template init; specs live in the flight archive
                       (the gates come from @smotastic/pocket-ci, ADR 0013)
```

## Working in it

The repository comes from the pocket-factory template: read [`AGENTS.md`](AGENTS.md), the
flight rules (the `flight-rules` skill, whose source is `apps/comms-server/skills/`) and the
[constitution](.specify/memory/constitution.md). `pnpm verify:local` runs the local gates (also the
pre-push hook); CI runs the full set. Work on a branch and follow the
[Git conventions](docs/engineering/git-and-pr-conventions.md).

## License

[MIT](LICENSE)
