---
name: comms-memory-core
description: Send an investigation's diagnosis to its to-do in the pocket-comms memory core. Use when your first prompt says you are an investigation of a to-do and you have finished diagnosing, or when the owner asks you to update the diagnosis.
---

# Send a diagnosis to a to-do in the memory core

The memory core is the owner's git repository of to-dos and notes (spec 051 and ADR 0026 of
pocket-comms). Only pocket-comms writes it: never clone it, commit to it or push to it. You speak
to it through the pocket-comms API.

An investigation is an agent started from an alert's to-do. Its first prompt names the to-do's id.
When you know the cause, or as much as you can find out without changing anything, send the
diagnosis once. Sending it again replaces the earlier one.

## Write the diagnosis

Markdown, short, for the owner to read on a phone:

- **Cause:** what went wrong, in one or two sentences.
- **Evidence:** the commands, logs, metrics or files that show it.
- **Next steps:** what you suggest, each with its risk. Do not do them: the owner decides.

## Send it

Run this with the to-do's id as `TODO_ID` and the diagnosis in `diagnosis.md`:

```sh
TODO_ID='<the to-do id from your first prompt>'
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
todo="$(jq -rn --arg id "$TODO_ID" '$id | @uri')"
answer="$(curl -sS "${auth[@]}" -w '\n%{http_code}' -X POST \
  "$base/api/v1/memory/todos/$todo/diagnosis" \
  -H 'content-type: application/json' \
  -d "$(jq -n --rawfile text diagnosis.md '{text: $text}')")"
echo "${answer##*$'\n'}"
echo "${answer%$'\n'*}"
```

Write `diagnosis.md` outside the planet's worktree (such as in a temporary folder), so it never
ends up in a commit.

## Read the answer

The first line is the HTTP status, then the body.

- `200`: written. Tell the owner in one line that the diagnosis is in the to-do.
- `404`: the memory core has no to-do with this id.
- `422`: the text is empty or longer than 20 000 characters.
- `403`: the request did not come through the owner's tailnet login.
- `503`: the instance has no memory core, or it cannot be written now. A `memory-core-not-pushed`
  problem means the diagnosis is saved and goes out with the next change.

On any status but `200`, do not retry and do not work around it: tell the owner the status and the
body's `detail`, and put the diagnosis in your answer instead.

## Before you finish

Check what this investigation taught you: the cause of the incident, its fix, a fact about the
environment. Keep it as a note with the `comms-notes` skill and link the to-do as `[[<to-do id>]]`,
or decide that nothing is worth a note. Search the notes first: an earlier investigation may have
found the same cause.

## Notes

- `COMMS_URL` overrides the server's address, such as `https://host.tailnet.ts.net`. Without it, on the server's own machine the skill uses `127.0.0.1` with the local access token of the settings folder (`COMMS_SETTINGS_DIR`, default `~/.config/pocket-comms`); elsewhere
  the address is this machine's tailnet name.
- Through Tailscale the request carries no token: the owner's Tailscale login is the access
  check. On the server's own machine it sends the local access token instead.
