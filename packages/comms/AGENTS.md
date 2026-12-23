# comms service

The backend of pocket-comms: it reads Herdr's agents and the agents' session files and serves
them over `CommsApi`, it starts new tasks in Herdr worktrees and closes them, it reads,
closes and marks in progress the planets' issues on each planet's forge (Gitea, GitHub or GitLab, ADR 0031), it runs the brainstorm with Pi, which reads the planets' committed code (spec 054) and proposes new issues and edits of existing ones, it keeps the images
the owner attaches to a prompt or a brainstorm message and attaches the chosen ones to approved issues on the forge, it pushes a notification to the owner's devices when an agent
needs them, it follows the background work and the subagents of Claude agents, and it keeps the
pull requests agents attach to their conversation and reads their changes from their forge. Its behaviour is specs 004, 005, 006, 007, 010,
011, 013, 014, 015, 017, 018, 019, 020, 022, 023, 024, 025, 026, 027, 030, 031, 032, 034, 035,
038, 048, 049, 051, 052, 054, 055, 056, 070 and 071, under `pocket-comms/` in the flight archive (ADR 0023). It keeps the
memory core, where alerts become to-dos that the owner investigates (spec 051, ADR 0026) and
agents and the brainstorm keep notes (spec 055), and shows it on the memory core screen (spec 052).
Its one database, PostgreSQL, holds only the logbook (ADR 0024), and is optional (the database
URL in Settings). The instance's settings live in the settings folder, set in the app, with each
secret encrypted under the settings key (ADR 0028); adapters whose settings can change while the
server runs are built through `reloading` (`apps/comms-server/src/live-settings.ts`) or read
`LiveSettings` at each use, so a consumer reads a port's members at each use, never once at its
build. Access is the allowed Tailscale login, a login cookie or the local access token (ADR 0029). Seen completions, last status changes and the background work read from
each session file live in server memory; the brainstorm is a JSON file in the state folder, attached images are files in its `images` folder, the push devices and the
VAPID key pair are two JSON files in its `push` folder, the owner's quick replies are
`quick-replies.json` in the state folder, and the agents' attached pull requests are
`pull-requests.json` there, by the session id of each agent's conversation, and the task starts
whose first prompt is not yet delivered are `task-starts.json` there, by worktree folder, and
the planets the owner registered, with their settings, are `planets.json` there (ADR 0018), and
the mission queue with every mission's state is `missions.json` there; the mission bot's git
credential file is `mission/git-credentials` there, mode 600 (ADR 0019), and the mission
settings with the usage status line are `mission/claude-settings.json` there; Autopilot's
settings, triage record and current window are `autopilot.json` there, and the usage limits the
missions' Claude reports are `limits/<session>.json` there (ADR 0021), each with its latest limit
windows (spec 048); the owner's model defaults are `models.json` there (spec 048); the memory core's setting, with
the owner's token, is `memory-core.json` there, mode 600 (spec 056).
The older files still name a planet `project`, the word from before spec 034.

## Where each file type goes

| What                                                                             | Where                                                       |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `CommsApi`, wire schemas (shared by server and web)                              | `contract`                                                  |
| Agents, the overview rules, prompt and key rules, conversation entries, access   | `domain`                                                    |
| New task rules (planets order, branch, task, agent name)                         | `domain` (`src/task.ts`)                                    |
| Issue rules (remote, order, branch, task text, work per issue)                   | `domain` (`src/issue.ts`)                                   |
| Brainstorm entries, issue and edit proposals, issue reads, brainstorm images     | `domain` (`src/brainstorm.ts`)                              |
| Image rules (kinds, ids, limits, paths in a prompt)                              | `domain` (`src/image.ts`)                                   |
| Code reading rules (paths, the deny-list, binary files, limits, excerpts)        | `domain` (`src/planet-code.ts`)                             |
| Voice message rules, the speech-to-text service                                  | `@smotastic/pocket-agent` (`./speech`), wired by the server |
| Suggested replies, the quick replies' rules and default list                     | `domain` (`src/replies.ts`)                                 |
| Usage rules (records, Claude price table, sums, limit reports)                   | `domain` (`src/usage.ts`)                                   |
| Model rules (Claude aliases, the Pi list, `--model`, `/model`)                   | `domain` (`src/model.ts`)                                   |
| The model defaults file; Pi's model list (`pi --list-models`)                    | `infrastructure` (`src/model-settings`, `src/pi-models`)    |
| The quick replies file                                                           | `infrastructure` (`src/quick-replies`)                      |
| Release firmware rules (boards, versions, which releases count, the OTA slot)    | `domain` (`src/release-firmware.ts`)                        |
| Finding, downloading and keeping release firmware for the home listener          | `application` (`src/use-cases/release-firmware.ts`)         |
| Pull request rules (pages, the list, the unified diff and its limits)            | `domain` (`src/pull-request.ts`)                            |
| The attached pull requests file                                                  | `infrastructure` (`src/pull-requests`)                      |
| Task start rules (delivery, the start of an agent, an issue's recovery)          | `domain` (`src/task-start.ts`)                              |
| Planet and preflight rules (seed, registry, checks, autonomy level)              | `domain` (`src/planet.ts`)                                  |
| Which repositories are planets, the seed at start, preflight and its reuse       | `application` (`src/use-cases/planet*.ts`)                  |
| The planets file                                                                 | `infrastructure` (`src/planets`)                            |
| Starting an agent and its first prompt, kept as a task start                     | `application` (`src/use-cases/agent-launch.ts`)             |
| Mission rules (lanes, queue, facts → state, log, first prompt)                   | `domain` (`src/mission.ts`)                                 |
| Sending missions, the mission queue's loop, abort, resume, outcome               | `application` (`src/use-cases/missions.use-case.ts`)        |
| The missions file; the mission bot (each forge host's bot, the worktree's git)   | `infrastructure` (`src/missions`, `src/mission-bot`)        |
| The mission agent's Claude settings (auto mode, deny list)                       | `apps/comms-server/mission/claude-settings.json`            |
| The agent skill of a mission (post, merge and report as the bot)                 | `apps/comms-server/skills/comms-mission`                    |
| Memory core rules (entries, the file format, alerts → to-dos, the investigation) | `domain` (`src/memory-core.ts`)                             |
| The to-dos: alerts, read, done, investigate, diagnosis                           | `application` (`src/use-cases/todos.use-case.ts`)           |
| The memory core screen's reads and the note writes (`/memory`, spec 055)         | `application` (`src/use-cases/memory.use-case.ts`)          |
| The memory core's clone (pull, commit, push as the token's user, move)           | `infrastructure` (`src/memory-core`)                        |
| Memory core setting rules (git hosts, clone URLs, the author)                    | `domain` (`src/memory-core-setting.ts`)                     |
| The memory core setting file; the git host adapters (Gitea, GitHub, GitLab)      | `infrastructure` (`src/memory-core-settings`, `git-hosts`)  |
| The agent skill that sends an investigation's diagnosis                          | `apps/comms-server/skills/comms-memory-core`                |
| The task starts file                                                             | `infrastructure` (`src/task-starts`)                        |
| The agent skill that attaches a pull request                                     | `apps/comms-server/skills/comms-attach-pull-request`        |
| The flight rules and flight skills every agent gets (ADR 0016)                   | `apps/comms-server/skills/flight-*`                         |
| Linking the skills into the agents' skills folders                               | `apps/comms-server` (`src/skills.ts`, `src/link-skills.ts`) |
| The image store                                                                  | `infrastructure` (`src/images`)                             |
| Activity rules (snapshot diff, what is kept, prompt excerpts)                    | `domain` (`src/activity.ts`)                                |
| The activity recorder and timeline, read from the logbook                        | `application` (`src/use-cases/activity*`)                   |
| Logbook rules (kinds, entries, what a save changed, preflight changes)           | `domain` (`src/logbook.ts`)                                 |
| Recording and reading the logbook, the observed stores, the preflight check      | `application` (`src/use-cases/logbook*`, `preflight-watch`) |
| The logbook in PostgreSQL, its migrations and `runMigrations`                    | `infrastructure` (`src/logbook`)                            |
| The migration step                                                               | `apps/comms-server` (`src/migrate.ts`)                      |
| When an agent notifies, the notification's text                                  | `domain` (`src/notification.ts`)                            |
| The push watcher: when an agent notifies                                         | `application` (`src/use-cases/notify*`)                     |
| The push devices and keys, the sender, the push endpoints, the service worker    | `@smotastic/pocket-push`, wired by the server and web app   |
| Pi's tools and instructions, the brainstorm turns                                | `application` (`src/tools`, `src/use-cases/brainstorm*`)    |
| Pi's runtime and login                                                           | `@smotastic/pocket-agent` (ADR 0014), wired by the server   |
| The brainstorm file                                                              | `infrastructure` (`src/brainstorm`)                         |
| `AgentsInbound`, `TasksInbound`, `IssuesInbound`, ports, use cases               | `application` (`src/ports`, `src/use-cases`, `src/testing`) |
| Herdr socket, git, the forges through tea, gh and glab, session files, memory    | `infrastructure`                                            |
| HTTP handlers, problems, identity guard, health, web app route                   | `api`                                                       |
| Composition root, config, OpenAPI document                                       | `apps/comms-server`                                         |
| Web app                                                                          | `apps/comms-web`                                            |
| Pocket buddy, a voice client of the contract (speech, brainstorm)                | `apps/buddy`                                                |

## Rules of this service

- `MultiplexerOutbound` has no focus method on purpose: the app never moves the owner's Herdr focus
  (requirement 18). Do not add one. `worktree.open` always sends `focus: false`.
- The multiplexer is Herdr or hc (`COMMS_MULTIPLEXER`, ADR 0015, spec 033). The hc adapter
  (`infrastructure/src/hc`) takes an agent's status only from its OSC 7501 record (`statusOf`), never
  from the screen; an agent is a terminal labelled `comms.agent` or one whose record is from
  `claude-code` or `pi`. It starts the agent program from an argument array with `keep`, never as a
  shell line, sends a prompt with `terminal.send` and never `force`, and types text and keys as raw
  bytes through `terminal.attach` at the terminal's own size, never `terminal.keys`. An hc agent's
  session is its terminal's `comms.session` label, set by the Claude hook on `SessionStart` and by
  the Pi extension, which `pocket-comms install` and `upgrade` link to
  `~/.local/share/pocket-comms/current/dist/pi-extension.js`.
- `git`, Herdr and hc run with argument arrays, never through a shell. A planet is only ever a folder
  the repositories port lists; never accept a path from a request.
- Typed text (spec 024) goes through `MultiplexerOutbound.typeText` (`pane.send_text`), which never
  presses Enter: the owner submits a waiting agent question with the `enter` key. Do not add Enter to it,
  and do not route it through `prompt`, which submits.
- Answering an agent question from the conversation (spec 030) presses the keys of Claude's `AskUserQuestion`
  dialog, worked out in `answerSteps` from its behaviour as of Claude Code v2.1.323: a single
  choice's digit chooses and moves on, a multiple choice's digit toggles and `right` moves on, and
  `1` submits the review, which a lone single choice skips; a single choice whose options show
  previews moves by its digit and chooses with `enter`. `Input.answer` presses nothing unless
  the call is the latest entry of a Claude agent, has no result, and `showsQuestion` finds the
  fresh dialog on the screen; Herdr's status does not count, as it reports such an agent as done.
  Below a question's N options Claude draws `N+1. Type something` and `N+2. Chat about this`
  (spec 049): `answerSteps` types an own answer there (a single choice: the digit, the text,
  Enter; a multiple choice: Down N times, the text, Tab, Enter) between the keys, and `chatKeys`
  chooses Chat about this (its digit, or Down past options with previews, which have no Type
  something, and Enter). Both press nothing unless `showsDialogRows` finds the first question's
  rows where the call puts them. Claude Code v2.1.355 draws an "Ask" dialog instead (`dialogLook`
  tells the two apart; running sessions keep the old one, so both stay): the own-answer row is
  `N+1. Type something else`, a lone multiple choice submits with Enter on its Submit row and has
  no review, options never show previews, and there is no Chat about this, so `chatKeys` presses
  `esc`, which ends the call and leaves Claude waiting for the owner's message. When Claude Code changes its dialog, probe it live and change
  `answerSteps`, `chatKeys` and their tests together; never widen the keys API for it (`5`, `6`
  and `tab` are server-only dialog keys). The dialog ignores keys that reach it together as
  one input, so `sendKeys` sends each key in a request of its own, a pause (`keyGap`) apart.
  It also loses a key that reaches it with typed text (#214), so `typeText` waits `keyGap`
  after the text too. A busy Claude reads keys a pause apart as one input all the same, so
  `Input.answer` and `Input.chat` press one key at a time and wait until the screen changes
  (`shown`, at most two seconds) before the next: never send the keys of `answerSteps` or
  `chatKeys` in one `sendKeys`.
- Claude Code writes a waiting `AskUserQuestion` call to its session file only once it is
  answered, so the waiting call comes from the server's Claude hook
  (`apps/comms-server/src/claude-hook.ts`, its work in `claude-questions.ts`), which keeps it in
  `<state>/questions/<session>.json` until `PostToolUse`, `Stop`, `UserPromptSubmit` or
  `SessionStart`. The conversation reader adds it as the latest entry while the
  session file does not hold its id. The hook must never get in Claude's way: Node built-ins
  only, no output, exit `0`. `pocket-comms install` and `upgrade` connect it through the local
  Claude Code plugin `apps/comms-server/claude-plugin` (`PreToolUse` and `PostToolUse` with the
  matcher `AskUserQuestion`, `Stop`, `UserPromptSubmit` and `SessionStart`) and remove hand-made
  entries for it from `~/.claude/settings.json`; `COMMS_STATE_DIR` must match the server's when it
  is set.
- Suggested replies (spec 025) come from fixed rules in `suggestedReplies`, never from a model,
  and travel on the assistant entries. The web app offers them only in the Conversation view of an idle
  or done agent and sends one only as a prompt: a suggestion never presses a key, never types
  into a waiting agent question and never answers a blocked agent. A broken `quick-replies.json` is
  reported and a read never replaces it; only the owner's next save writes over it.
- A new agent gets its first prompt only while it is idle and ready: the app never answers an
  agent's dialog for the owner (spec 005, requirement 13). Never send `trust_repository`.
  Ready comes from `readAgent` (Herdr's `agent.get`), never from the snapshot: Herdr's
  `agent.start` may answer before the agent takes input, only `agent.get` finishes the start, and
  until then Herdr refuses a prompt as "not an active named agent". So the socket adapter's
  `prompt` reads the agent first.
- `ForgeOutbound` (ADR 0031) reads (also a pull request, its diff and its changed files for spec
  031), and writes only `closeIssue` (spec 010), `createIssue` (spec 013), `markInProgress` (spec
  015), `updateIssue` (spec 022) and `attachImage` (spec 023). Each planet's forge comes from its
  `origin` (`forge/detect.ts`); the adapters call the host's REST API through the CLI's `api`
  command as the owner is logged in (`tea api`, `gh api --hostname`, `glab api --hostname`): `GET`,
  a `PATCH` (GitLab: `PUT` with `state_event=close`) that only closes, a `PATCH`/`PUT` of exactly
  the title and body, a `POST` of exactly the title and body, a `POST` that creates the
  `status/in-progress` label and one that adds it to an issue, and one image upload to an issue
  (none on GitHub, which links the image on this server instead); never a write that replaces an
  issue's labels, and never a `DELETE`. Pocket Comms keeps no owner token: the CLIs hold them. A
  token read for one request (Gitea's image upload reads `tea`'s own login) never goes into a log,
  an error or the browser. Tests use fake CLI executables on `PATH` and recorded answers, never a
  real CLI or token.
- Attached pull requests (spec 031) come from agents through the guarded
  `POST /agents/:agent/pull-requests`, which the `comms-attach-pull-request` skill calls with
  `curl` on this machine's tailnet name: the home server is a user-owned tailnet node, so the
  request carries the owner's login. Never add a route outside the guard for it. Only pull
  requests on a planet's forge are accepted (`pullRequestOf`); the list keeps the forge, host,
  repository, number, URL and time, never a title or state, which are read from the forge each time. The diff is
  read up to `MAX_DIFF_BYTES` and parsed in the domain (`parseUnifiedDiff`); the browser never
  gets a forge token. Every deploy links the skills
  (this one and the flight skills) into `~/.claude/skills/` and `~/.pi/agent/skills/` with
  `dist/link-skills.js`, through the release's `current` path.
- Closing an agent removes only a workspace that both Herdr and git know as a linked worktree of
  a planet: git removes the checkout (`RepositoriesOutbound.removeWorktree`), then the multiplexer
  closes the workspace (`closeWorkspace`), so a refusal by git leaves the agents running. Never
  the primary checkout, never a path from a request. Without `force`, the server asks git for
  changes first and removes nothing when there are any.
  `force` comes only from the owner's explicit Discard changes and close.
- Every agent the app starts goes through `makeAgentLaunch` (spec 005 and spec 032): it keeps the
  task start at each step and forgets it once Herdr accepts the prompt. Do not start an agent or
  send a first prompt around it. A prompt Herdr did not answer is `uncertain` and is sent again
  only on the owner's explicit Send anyway, never by the server; a refused one is `not-sent`. A
  start that was `pending` when the server stopped reads `uncertain` (`TaskStartsInbound.layer`).
  A failing `task-starts.json` is logged and never fails a start. The kept prompt holds the
  additional information of spec 021 until the start is forgotten (on delivery, Dismiss, closing
  the agent, or when git no longer lists the worktree); it never goes to Gitea.
- Start an agent here (spec 032) takes the worktree only from the planet's git worktree list,
  matched by the issue's branch, never the primary checkout, and never a path from a request; it
  refuses a worktree with a live agent or a `pending` start, and never adds a worktree.
  It opens a new shell with `tab.create`, or `worktree.open` when Herdr has no workspace for it.
- Implementing an issue goes through the spec 005 `create` use case; do not copy its rules. It
  marks the issue in progress only after the task exists, and a failed mark never fails the start.
  Whether an issue is in progress is `isInProgress` in the domain; the web app only groups by it.
- The owner's additional information for an issue start (spec 021) lives only in that agent's
  first prompt, through `issueTask`: never write it to Gitea and never store it.
- Models and usage (spec 048): an agent starts on `--model` only with a model its kind offers
  (Claude's aliases, or a Pi model `pi --list-models` lists); a saved default its kind no longer
  offers is left out. `/model <name>` goes to an agent only while it is idle or done, never while it
  works or waits. Usage comes from the session files only (one record per Claude `message.id`, the
  last line's counts); a Claude cost is an estimate from the price table in `src/usage.ts`, which
  is updated by hand, and a model it does not name shows no cost. Subagents' files are not counted.
  The brainstorm's model changes through the runtime's model choice, never by restarting it.
- Pi runs through the agent package's `AgentRuntime` and turn engine (ADRs 0012, 0014): the
  application imports `@smotastic/pocket-agent` and `./chat` only, the server `./pi`, tests
  `./testing`; the contract, the brainstorm file and the web app take the chat stream's `./chat`; no
  code here imports `@earendil-works/*`. A runtime change goes into pocket-factory's package and
  comes here as a catalog bump. Pi's tools only read (planets, open issues, one
  issue, `README.md` and `AGENTS.md`), none takes a path, and `propose_issue` and
  `propose_issue_edit` end the turn. Only the owner's decision on a proposal creates or changes an
  issue. Do not give Pi a tool that writes.
- An edit applies only while the issue's title and body equal the ones Pi read (`baseChanged`);
  the server re-reads the issue right before the `PATCH`, and before uploading any image.
- The brainstorm streams through the package's chat feed (spec 026): its entries are one
  numbered log behind `ChatLog`, saved with the brainstorm file, with one feed key whose numbers go on
  across a New brainstorm (`brainstormStarted`). A proposal that changes is recorded again; never rewrite an
  entry. A tool row carries only `describeBrainstormCall`'s target, never a tool's input or
  output. The brainstorm is answering before it records what starts a turn and idle before the turn's
  end is recorded, so the sheet reads the state again on those entries.
- Brainstorm images (spec 023) are images of the image store, numbered across the brainstorm
  (`brainstormImages`). Pi names them by number; only the owner's choice on the card goes to the forge,
  and only on approval. Each upload is saved on the proposal (`attached`) before the next, so a
  retry never uploads one twice and never creates a second issue; the `## Images` block is
  appended to the body last. Pi gets the bytes only when the runtime `seesImages`. Pi may propose an edit only for an
  issue it read in this brainstorm, and never for one whose body was cut.
- The brainstorm is optional: without its model settings the server starts and the brainstorm says
  it is not set up. No test in CI calls a model; the use case runs on the package's scripted
  runtime.
- Every route goes through the Tailscale identity guard (`api/src/identity.ts`), and the server
  listens on `127.0.0.1` only. Do not add a route outside `commsServerLayer`.
- Session file formats are undocumented. Parsers skip what they do not know; tests use the
  anonymised fixtures in `infrastructure/src/testing/fixtures`. Never commit a real session file.
- Background work comes from Claude's session file only (`conversation/claude-background.ts`); Herdr's
  status stays as Herdr reports it, and the background work only keeps a done agent out of Needs
  you and holds its done push (spec 020). The overview and the push count it with the same
  `makeBackgroundOf`. A subagent id from a request must match `^[a-z0-9]{1,64}$` before it names a file, and
  only files below the session's own `subagents` folder are read.
- Images go to an agent as absolute paths in the prompt (Herdr takes text only). The image store
  names every file itself (`<id>.<ext>`), opens only names of that shape that are plain files, and
  an image id from a request is only ever looked up, never joined into a path. The server checks
  an upload by its content (JPEG or PNG), never by its name or declared type.
- Voice messages go to the speech-to-text service through the agent package's `Transcriber`, and
  only the server calls it (`COMMS_SPEECH_URL`, on the home server's loopback). A voice message stays in
  memory: never write it to disk or log it. The server checks a voice message by its content, never by its name or
  declared type, sends no language, and a reason never names the service's address. Without both
  settings the server starts and the brainstorm state says `voice: false`.
- The activity recorder runs in `ActivityInbound`'s layer scope from server start and records only
  what the server observes: Herdr snapshots and the prompts, keys and typed text Herdr took from
  the app. The
  timeline keeps a prompt's first line, at most 80 characters, never the whole prompt.
- The logbook (ADR 0024) is append-only: never update or delete an entry, and never write one
  from a use case for another. It observes: `logbookStoresLayer` wraps the planets, missions and
  Autopilot stores and records what each save changed, the activity recorder writes the agents
  entries, and the launch writes the task start. Every write goes through `makeRecordLogbook`,
  which logs and drops a failed write: the logbook never fails what it records. Its migrations
  follow ADR 0004 and stop for the owner; `AGENTS.md` names their folder in `migrations`.
- Web Push is `@smotastic/pocket-push` (pocket-factory ADR 0019): its ports, `notifyAll`, its
  `push` group and endpoints, its file store and sender, and the browser's and service worker's
  side. Comms decides only when and what to notify; a push change is a catalog bump, never a copy
  here. The server passes `folder: <stateDir>/push`, where comms kept its keys and devices
  before the package: another folder means new keys, and new keys end every subscription.
- A notification carries only the agent's name, its planet and at most 120 characters of its question
  or last message. Every Web Push message must show a notification on the device (the push side of
  the service worker, `apps/comms-web/src/push-worker.ts`, never skips one), or the browser drops
  the subscription.
- The web app is an installable web app on `@smotastic/pocket-pwa` (pocket-factory ADR 0023): its
  service worker `apps/comms-web/src/sw.ts` (built by `pocketPwa`, served at `/sw.js`) holds the
  app shell, leaves the API to the network (`src/offline/rules.ts`) and shows the pushes. The
  kit's update controller reloads the app when `/health/live` reports another version than the
  page's `COMMS_VERSION`; a form with typed text holds the reload (`useReloadHold`). The server
  sends the page, `sw.js`, `registerSW.js` and the manifest with `no-cache` and the hashed
  assets as `immutable`.
- The memory core (spec 051, ADR 0026) is written only by this server, in its clone, as the
  user of the token the owner set in Settings, or as the mission bot on the app's Gitea (spec
  056): every change pulls with a rebase, commits once and pushes, never forces. A refused
  push keeps the commit for the next write, even one that changes nothing; when such a commit
  conflicts with the memory core, the memory core wins and the change at hand is written again.
  A to-do is read only from the file its id names, and written only inside `todos/`. Agents reach it only through the API (the
  `comms-memory-core` and `comms-notes` skills); never give an agent the clone, the token or the bot's credentials.
  git gets the memory core's token only per command, in its environment (`http.extraHeader`),
  never in a file or a URL (git's credential store erases a token after one refused login); every
  git error passes `redact`, and no answer, log line or problem holds the token. The domain
  owns the file format and skips any file it cannot read. Alerts come through the identity guard
  like every request: pocket-cloud's containers call the tailnet URL and carry the owner's login.
  An investigation's first prompt asks it to change nothing; nothing enforces that.
- After a contract change run `pnpm nx run comms-server:openapi` and commit the document.

## Run and test

`pnpm dev` and `pnpm start` from the repository root; see the [README](../../README.md).
`pnpm nx run-many -t test -p 'comms-*'` runs the service's tests. Herdr and hc adapter tests start
a fake Unix socket server; no test needs a running Herdr or hc.
