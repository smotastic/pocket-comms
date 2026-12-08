---
name: comms-attach-pull-request
description: Attach a pull request (a GitLab merge request too) of a planet's forge to this agent's pocket-comms conversation, so the owner can read its changes on their phone. Use right after creating a pull request, or when the owner asks to attach an existing one. Needs to run inside Herdr or hc.
---

# Attach a pull request to this agent's pocket-comms conversation

pocket-comms shows the owner the pull requests an agent attached, next to the agent's
conversation, with their changed files and diff. Attach each pull request you create, and any
existing one the owner asks you to attach. Attaching the same one again changes nothing, so it is
safe to repeat.

Pull requests on any planet's forge can be attached: Gitea, GitHub or GitLab (spec 031, spec 067 of
pocket-comms). A GitLab merge request counts as a pull request here.

## Attach

Run this once per pull request, with its page on the planet's forge as `PR_URL`, such as
`https://<gitea>/<owner>/<repo>/pulls/<number>`, `https://github.com/<owner>/<repo>/pull/<number>`
or `https://<gitlab>/<group>/<sub>/<repo>/-/merge_requests/<number>`:

```sh
PR_URL='<the pull request page on the planet'"'"'s forge>'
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
# The agent's terminal in hc or its pane in Herdr: the one the server knows. A task in hc that
# shows in a Herdr space has both, and the server knows only the one of its multiplexer.
agents="$(curl -sS "${auth[@]}" "$base/api/v1/agents")"
pane=''
for id in "${HC_TERMINAL_ID:-}" "${HERDR_PANE_ID:-}"; do
  if [ -n "$id" ] && jq -e --arg id "$id" \
    '[.. | objects | .paneId? // empty] | index($id) != null' >/dev/null <<<"$agents"; then
    pane="$id"; break
  fi
done
if [ -z "$pane" ]; then echo 'pocket-comms knows no agent in this terminal: nothing to attach to.'; else
  agent="$(jq -rn --arg pane "$pane" '$pane | @uri')"
  # The answer stays in this shell, so agents attaching at once never read each other's.
  answer="$(curl -sS "${auth[@]}" -w '\n%{http_code}' -X POST \
    "$base/api/v1/agents/$agent/pull-requests" \
    -H 'content-type: application/json' \
    -d "$(jq -n --arg url "$PR_URL" '{url: $url}')")"
  echo "${answer##*$'\n'}"
  echo "${answer%$'\n'*}"
fi
```

Instead of a page you may send the repository and number:
`-d '{"repository":"<owner>/<repo>","number":<number>}'`.

## Read the answer

The first line is the HTTP status, then the body.

- `200`: attached. The body is the pull request with its `title` and `state`. Tell the owner in
  one line, such as "Attached owner/repo #12 to this conversation in pocket-comms."
- `422`: the address is not a pull request on a planet's forge. Its `errors[0].message` says why.
- `404`: the forge has no such pull request, or the app cannot read it; or the agent is unknown.
- `409`: this agent has no conversation, already has 20 pull requests attached, or the forge's CLI
  on the server's machine is missing or not logged in for the forge's host.
- `403`: the request did not come through the owner's tailnet login.
- `503`: the forge or the server's state cannot be reached now.

On any status but `200`, do not retry and do not work around it: tell the owner the status and the
body's `detail` (or `errors[0].message`), and carry on with your task.

## Notes

- `COMMS_URL` overrides the server's address, such as `https://host.tailnet.ts.net`. Without it, on the server's own machine the skill uses `127.0.0.1` with the local access token of the settings folder (`COMMS_SETTINGS_DIR`, default `~/.config/pocket-comms`); elsewhere
  the address is this machine's tailnet name.
- Through Tailscale the request carries no token: the owner's Tailscale login is the access
  check; on the server's own machine it sends the local access token. The server reads the forge
  through the forge's CLI (`tea`, `gh` or `glab`) as it is logged in on the server's machine.
