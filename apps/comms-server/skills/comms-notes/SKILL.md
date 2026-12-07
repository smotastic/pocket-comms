---
name: comms-notes
description: Read and keep notes in the pocket-comms memory core - what agents learn that outlives one conversation. Use before you start work (read the notes for your planet), whenever you learn something worth keeping, and before you finish a task, a mission or an investigation.
---

# Keep what you learn as notes in the memory core

The memory core is the owner's git repository of to-dos and notes (spec 055 and ADR 0026 of
pocket-comms). A **note** is knowledge that outlives your conversation, so the next agent does not
find it again. Only pocket-comms writes the memory core: never clone it, commit to it or push to
it. You speak to it through the pocket-comms API.

You decide alone what to keep; the owner sees every change on the memory core screen and can undo
it.

## What is worth a note

Keep it when another agent, on another day, would otherwise lose time on it:

- a planet's gotchas and how-tos (a command that needs a flag, a check that is flaky and why);
- the cause of an incident and its fix;
- the owner's preferences for how work is done;
- facts about the environment: hosts, services, which repository does what;
- learnings about tools and libraries (Effect, TanStack, tea, Docker, Claude Code);
- research findings, with their sources and conclusion;
- decisions outside any planet, such as a home server or hardware choice.

Do not keep:

- what the repository already records: code, docs, ADRs, specs, git history;
- what matters only for the task at hand;
- secrets, tokens or credentials, ever.

## Before you start: read the notes

List the notes for your planet (this also lists the notes for every planet), read the summaries,
and read the bodies that matter for your work:

```sh
# The server: COMMS_URL, else this machine's own with the local access token, else Tailscale.
settings="${COMMS_SETTINGS_DIR:-$HOME/.config/pocket-comms}"
auth=()
if [ -n "${COMMS_URL:-}" ]; then
  base="$COMMS_URL"
elif [ -r "$settings/access-token" ]; then
  base="http://127.0.0.1:$(jq -r '.values.port // "4410"' "$settings/settings.json" 2>/dev/null || echo 4410)"
  auth=(-H "Authorization: Bearer $(cat "$settings/access-token")")
else
  base="https://$(tailscale status --json | jq -r '.Self.DNSName | rtrimstr(".")')"
fi
planet="$(basename "$(git remote get-url origin 2>/dev/null)" .git)"
curl -sS "${auth[@]}" -G "$base/api/v1/memory/notes" --data-urlencode "planet=$planet" \
  | jq -r '.notes[] | "\(.id)\t\(.planet // "all")\t\(.summary)"'
```

Narrow the list with `--data-urlencode "tag=<tag>"` or search the title, summary, tags and body
with `--data-urlencode "q=<text>"`. Read one note:

```sh
curl -sS "${auth[@]}" "$base/api/v1/memory/notes/<id>" | jq -r '.body'
```

When a note you read is wrong or out of date, fix it (replace) or delete it in the same task.

## Keep a note

1. **Search first** (`q=` with the key words). When a note covers the same thing, replace it with
   the merged content instead of adding a second one. To merge two notes, replace one and delete
   the other.
2. Write the note in `note.md` outside the planet's worktree (such as in a temporary folder), so
   it never ends up in a commit. Start the body with a `# ` title. Link other notes and to-dos as
   `[[id]]`.
3. Create it with a readable id, such as `worktree-no-git-identity` (letters, digits, `.`, `_`,
   `-`):

```sh
id='<id>'
answer="$(curl -sS "${auth[@]}" -w '\n%{http_code}' -X POST "$base/api/v1/memory/notes" \
  -H 'content-type: application/json' \
  -d "$(jq -n --arg id "$id" --arg summary '<one line>' --arg planet "$planet" \
    --rawfile body note.md \
    '{id: $id, summary: $summary, planet: $planet, tags: ["<tag>"], body: $body}')")"
echo "${answer##*$'\n'}"
echo "${answer%$'\n'*}"
```

Use `planet: null` (`--argjson planet null`) for a note about every planet or none.

Replace a note as a whole (its `created` stays) with the same body shape, without `id`:

```sh
curl -sS "${auth[@]}" -w '\n%{http_code}' -X PUT "$base/api/v1/memory/notes/$id" \
  -H 'content-type: application/json' \
  -d "$(jq -n --arg summary '<one line>' --arg planet "$planet" --rawfile body note.md \
    '{summary: $summary, planet: $planet, tags: ["<tag>"], body: $body}')"
```

Delete one:

```sh
curl -sS "${auth[@]}" -w '\n%{http_code}' -X DELETE "$base/api/v1/memory/notes/$id"
```

## Read the answer

The create command prints the HTTP status first, then the body; the others print the body, then
the status.

- `200` or `201`: written; `204`: deleted.
- `409`: a note with this id exists. Read it and replace it instead.
- `404`: no note has this id.
- `422`: a field fails a check; the body names it. The summary is one line of at most 200
  characters; the body at most 20 000; at most 20 tags of one word each; the planet one of the
  instance's planets or `null`.
- `403`: the request did not come through the owner's tailnet login.
- `503`: the instance has no memory core, or it cannot be written now. A `memory-core-not-pushed`
  problem means the note is saved and goes out with the next change.

On any other failure, do not retry and do not work around it: tell the owner the status and the
body's `detail`.

## Before you finish

Ask yourself: what did I learn that the next agent should know? Keep it with this skill, or decide
that nothing is worth a note. Say in one line which notes you wrote, changed or deleted.

## Notes

- `COMMS_URL` overrides the server's address, such as `https://host.tailnet.ts.net`. Without it, on the server's own machine the skill uses `127.0.0.1` with the local access token of the settings folder (`COMMS_SETTINGS_DIR`, default `~/.config/pocket-comms`); elsewhere
  the address is this machine's tailnet name.
- Through Tailscale the request carries no token: the owner's Tailscale login is the access
  check. On the server's own machine it sends the local access token instead.
