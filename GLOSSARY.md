# Pocket Comms

The words of Pocket Comms: the owner watching and steering their coding agents from a phone,
turning ideas into issues in a brainstorm, sending issues on missions that agents carry out
alone, and capturing ideas by voice. Words about how pocket
apps are built and run, including **coding agent**, come from pocket-factory and pocket-cloud.

## Language

### Agents

**Owner**:
The one person whose coding agents these are and who uses the app.
_Avoid_: user, operator

**Agent**:
In Pocket Comms, always a coding agent running in a workspace, known by its name or by the
address the multiplexer gives it.
_Avoid_: session, process, pane, terminal (for the agent)

**Multiplexer**:
The program that runs the agents in terminals that outlive the owner's window, such as Herdr or
hc. The app works with one at a time.
_Avoid_: runtime, terminal (for the program), host

**Agent status**:
What an agent is doing: **working**, **blocked**, **done**, **idle** or **unknown**.
_Avoid_: state

**Needs you**:
The agents waiting on the owner: blocked, or done with a result the owner has not yet seen and no
background work still running.
_Avoid_: attention, unseen, inbox

**Seen**:
Said of an agent's latest result once the owner has looked at it.
_Avoid_: read, acknowledged

**Conversation**:
What an agent and the owner have said to each other, read from the agent's own record of its
work and shown as a chat.
_Avoid_: transcript, chat, session, log

**Screen**:
An agent's terminal, shown as it is.
_Avoid_: terminal view, pane, console

**Prompt**:
A message the owner sends to an agent, which submits it.
_Avoid_: message (unqualified), input, command

**Agent question**:
Something an agent asks the owner and waits on, answered with a choice or typed text.
_Avoid_: dialog (that is the coding agent's own on-screen prompt), permission request, question
(unqualified)

**Quick reply**:
A reply the owner saved to send with one tap.
_Avoid_: canned reply, template

**Suggested reply**:
A reply the app offers from fixed rules, given what the agent is waiting on.
_Avoid_: smart reply, AI reply

**Background work**:
A shell, monitor or subagent an agent keeps running while it is otherwise done.
_Avoid_: job, task, process

**Subagent**:
An agent another agent delegated work to, with its own conversation. It is **running** until it
reports back, or **ended**; one with no new entry in its conversation for three hours has ended
until a new entry arrives.
_Avoid_: child agent, worker, stale

**Activity**:
The timeline of what happened across all agents over the last day: the logbook's agents entries.
_Avoid_: feed, log, activity (for an agent's current step)

**Model**:
The language model an agent or the brainstorm runs on, such as Claude's Opus or a Pi model named
`provider/id`; the owner chooses it at an agent's start, during its conversation, or as a default
in Settings.
_Avoid_: LLM, engine, AI (for the model)

**Usage**:
The tokens and the cost of a conversation, or of today over the live agents; a Claude cost is an
estimate from list prices.
_Avoid_: consumption, spend, billing

**Usage limit**:
One of Claude's limits on how much it may be used, over 5 hours or 7 days, as a mission's status
line reports it.
_Avoid_: quota, rate limit, budget (that is Autopilot's)

**Current step**:
What a working agent is doing right now, such as thinking or running a tool.
_Avoid_: activity, status

### Planets and issues

**Planet**:
One git repository the owner works on and has registered with Mission Control; the
repositories below the projects root that are not registered are not planets.
_Avoid_: project, repository (in prose, for a planet), repo, workspace group

**Forge**:
The git host of a planet's `origin` (Gitea, GitHub or GitLab, also GitHub Enterprise and a
self-hosted GitLab) and the CLI that reaches it: `tea`, `gh` or `glab`, logged in on the machine.
It holds the planet's issues, pull requests and CI (ADR 0031).
_Avoid_: the app's Gitea, provider, remote (that is git's name for one repository)

**Workspace**:
One place where agents run, usually on a worktree of a planet; workspaces without a planet fall
under **Other**.
_Avoid_: tab, session, planet

**New task**:
Starting work on a planet: the task text, a branch for a new worktree, and optionally an agent.
_Avoid_: job, ticket, task (unqualified)

**Task start**:
A new task's worktree and agent, kept with the agent's first prompt until the agent has it, so the
owner can send it later into the same worktree and agent.
_Avoid_: launch, partial start, job

**Delivery**:
Where a task start's first prompt is: pending, not started, not sent, uncertain or delivered.
_Avoid_: prompt status, sent state

**Issue**:
A tracked piece of work in a planet's issue tracker.
_Avoid_: ticket, task, bug

**Issue work**:
The worktrees and agents working on one issue's branch.
_Avoid_: issue branch, progress

**Pull request**:
A proposed change to a planet on its forge, with its changed files; on GitLab, a merge request.
_Avoid_: PR, MR, merge request (in prose)

**Attached pull request**:
A pull request an agent added to its conversation, so the owner can read its changes there.
_Avoid_: linked PR, session PR

**Current work**:
The issue and the attached pull requests of one agent; in Herdr, of the agent in the focused
terminal. Its issue is the one of the agent's mission, else the one whose number its branch
carries. Not the same as **Issue work**, which starts from the issue.
_Avoid_: current issue, active task

### Mission Control

**Mission Control**:
The part of Pocket Comms that runs missions on the planets and keeps the flight rules.
_Avoid_: orchestrator, scheduler, autopilot (that is an autonomy level)

**Flight rules**:
The rules every agent that Pocket Comms starts works by, on every planet; a planet may add
stricter rules but never looser ones.
_Avoid_: constitution (that is a planet's own engineering rules), policy, workflow

**Mission**:
One issue an agent carries out on its own, from being sent on its mission to its deploy.
_Avoid_: job, run, autonomous task, task

**Lane**:
The path a mission takes: **full flight** or **hop**.
_Avoid_: track, mode, workflow

**Full flight**:
The lane in which the agent grills the owner first and then ships without asking again.
_Avoid_: grilled lane, feature lane, spec lane

**Hop**:
The lane in which the agent ships a small change without grilling.
_Avoid_: direct lane, fast lane, quick fix

**Grilling**:
The interview in which an agent questions the owner until they share one understanding; the
owner's confirmation approves the work.
_Avoid_: interview, clarification, Q&A

**Mission queue**:
The missions waiting for their turn, first in, first out until the owner reorders them.
_Avoid_: countdown, backlog, queue (unqualified)

**Mission bot**:
The forge user as whom every mission on a forge host commits, pushes, comments and merges; one per
forge host, each with its own token (ADR 0031).
_Avoid_: bot account, service user, agent user

**Held mission**:
A mission that did not start when its turn came, because its planet was no longer ready.
_Avoid_: skipped, paused, blocked

**Lost mission**:
A running mission whose agent is gone, such as after a restart; it waits for the owner.
_Avoid_: dead, crashed, orphan

**Mission log**:
The finished missions, newest first, with their outcomes.
_Avoid_: history, report, finished list

**Release**:
A planet's version that a tag names, such as `pocket-galaxy-v0.19.0`; the mission bot cuts the
next one after a merge.
_Avoid_: build, version bump, tag (unqualified)

**Deploy check**:
One of the checks that tell whether a planet deploys its merged missions; they never change go
or no-go.
_Avoid_: deploy readiness, recipe check

**Fix issue**:
The issue a failed release or deploy opens; its planet is paused until the issue is closed.
_Avoid_: incident, rollback ticket

**Preflight**:
The checklist that tells whether a planet is ready for missions; its result is **go** or **no-go**.
_Avoid_: readiness check, agent readiness, health check

**Planet profile**:
What a planet declares about itself in the `json mission-control` block of its `AGENTS.md`: its
verify command, an optional conventions check, an optional deploy recipe, its releases, and
`"ci": "none"` when it has no CI (ADR 0033).
_Avoid_: planet config, manifest

**Flight archive**:
The one git repository of an instance that holds every planet's specs, plans, tasks and verify
findings, as `<planet>/NNN-slug/`; it is never a planet.
_Avoid_: specs repository, spec repo, docs repository

**Autonomy level**:
How much Mission Control may do on a planet alone: **manual**, **missions** or **autopilot**.
_Avoid_: mode, trust level

**Autopilot**:
The autonomy level at which Mission Control chooses issues and their lanes by itself.
_Avoid_: watchdog, scout, auto mode

**Autopilot window**:
The time of day, set by the owner, in which Autopilot may triage and send missions.
_Avoid_: night mode, schedule, shift

**Triage**:
Autopilot's reading of a planet's open issues, which labels each a hop, a full flight or not ready.
_Avoid_: grooming, classification, sorting

**Budget**:
The most missions Autopilot may send in one Autopilot window.
_Avoid_: quota, limit (that is Claude's usage limit), cap

**Logbook**:
The durable, append-only record, kept forever, of what happened on the planets, the missions,
Autopilot and the agents; each entry has a kind: planets, preflight, missions, Autopilot or agents.
_Avoid_: history, audit log, event log, journal

### Brainstorm

**Brainstorm**:
The owner talking with Pocket Comms' embedded agent to shape ideas into issues.
_Avoid_: chat, brainstorm chat, conversation (that is an agent's)

**Proposal**:
A change the brainstorm suggests and the owner accepts or discards: a new issue (**issue
proposal**) or a change to an existing one (**edit proposal**).
_Avoid_: draft, suggestion

### Voice and images

**Voice message**:
Recorded speech the owner sends, turned into text before it is used.
_Avoid_: clip, recording, audio, voice note

**Transcription**:
The text made from a voice message.
_Avoid_: transcript (that is not a term here), STT result

**Image**:
A picture the owner attaches to a prompt or the brainstorm.
_Avoid_: picture, photo, attachment, screenshot

**Pocket buddy**:
The small voice client that captures ideas and sends them to the brainstorm.
_Avoid_: buddy app, recorder, device

**Outbox**:
Voice messages the pocket buddy recorded but has not yet delivered.
_Avoid_: queue, pending, drafts

**Home listener**:
The second HTTPS port of Pocket Comms, off by default, where a pocket buddy on the home network
delivers its voice messages and gets its release firmware (ADR 0032). It serves nothing else.
_Avoid_: LAN server, buddy port, second server

**Release firmware**:
The firmware file of one version (`pocket-buddy-m5-X.Y.Z.bin`) that a release of the pocket
buddy's planet holds and that a pocket buddy installs from the home listener (spec 071).
_Avoid_: OTA image, update file, binary

**Buddy token**:
The named secret a pocket buddy sends to the home listener; made and revoked in Settings.
_Avoid_: device token, API key, pairing code

**MCP server**:
The tools Pocket Comms offers an outside agent's server, such as pocket-bridge, at `/mcp` over the
Model Context Protocol: `list_planets`, `create_issue`, `list_issues`, `read_issue`, `planet_status`
and, once the owner approved, `send_on_mission`, `start_issue` and `update_issue` (specs 073 to 076,
ADRs 0034 to 0038).
_Avoid_: tool API, agent endpoint, plugin

**Tool token**:
The named secret an outside agent's server sends to the MCP server; made and revoked in Settings.
It opens no other route.
_Avoid_: MCP token, API key, bridge token

### The memory core

**Memory core**:
The one git repository of an instance that holds the agents' memory as Markdown files: the
planets' to-dos and the notes of agents and the brainstorm. It is local (on this machine only,
never pushed) or on a git host (spec 066). Only Pocket Comms writes it; it is never a planet, and it
holds no personal life admin (ADR 0030).
_Avoid_: brain, second brain, knowledge base, vault

**Git host**:
The server software that holds the memory core's repository: Gitea, GitHub or GitLab, also
self-hosted. The owner chooses it in Settings, with the repository and a token (spec 056).
_Avoid_: forge (that is a planet's git host), provider, remote

**Entry**:
One Markdown file in the memory core; its kind is **to-do** or **note**.
_Avoid_: record, document, item

**To-do**:
An entry for open work, such as one an alert made; it is **open** or **done**.
_Avoid_: task (that is a new task's), ticket, issue (that is the tracker's)

**Note**:
An entry that holds knowledge that outlives one agent, with a one-line summary and a planet (or
none); agents and the brainstorm keep and curate notes alone. A to-do can come from a note.
_Avoid_: memo, page

**Knowledge**:
What outlives one piece of work, such as a note, an ADR or the glossary (ADR 0030).
_Avoid_: brain, wisdom

**Project information**:
What belongs to one piece of work and stops changing when the work merges, such as a spec, a
plan, tasks, an issue or a pull request; it lives in the flight archive and the tracker, never
in the memory core (ADR 0030).
_Avoid_: project knowledge, docs

**Alert**:
A message of the owner's monitoring (Alertmanager or Grafana) that something is wrong; one
**firing** of it lasts from its start until it resolves.
_Avoid_: notification (that is the push to the owner's devices), incident, alarm

**Investigation**:
An agent the owner starts from an alert's to-do to find the cause and suggest next steps; it
changes nothing without the owner.
_Avoid_: diagnosis agent, triage (that is Autopilot's)

### Reaching the owner

**Notification**:
A push message to the owner's devices when agents need them.
_Avoid_: alert, push (as a noun), message (unqualified)

**Device**:
A phone or browser of the owner's that receives notifications.
_Avoid_: client, subscriber, device (for the pocket buddy)

### The install

**Instance**:
One running Pocket Comms with its own settings folder, state folder, logbook, flight archive and
memory core; instances share nothing. Its planets' forges come from their origins and the forge
CLIs logged in on its machine (ADR 0031).
_Avoid_: deployment, server (for the whole install), tenant

**Release tarball**:
The file `pocket-comms-<version>.tar.gz` that a `comms-v` release carries: the built server and
web app with their dependencies and the `pocket-comms` command that installs them as a service.
_Avoid_: bundle, package, artifact

**Settings folder**:
The folder `~/.config/pocket-comms` of an instance: its settings, set in the app, its encrypted
secrets and its settings key (ADR 0028). The data stays in the state folder.
_Avoid_: config, configuration file, .env

**Settings key**:
The random key in the settings folder that encrypts each secret of the settings.
_Avoid_: master key, password

**Login link**:
A one-time link to `127.0.0.1` that `pocket-comms open` prints; it lets a browser on the machine
itself use the app without Tailscale (ADR 0029).
_Avoid_: magic link, invite

**Local access token**:
The token in the settings folder that programs of the same OS user (the comms skills, the Herdr
mod, the buddy) send to use the API without Tailscale.
_Avoid_: API key, password
