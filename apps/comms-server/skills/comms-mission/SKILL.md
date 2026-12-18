---
name: comms-mission
description: How an agent works on a Pocket Comms mission - post on the issue, open and merge the pull request as the mission bot on the planet's forge (Gitea, GitHub or GitLab), and report the outcome. Use when your first prompt says you are on a mission; it overrides the forge commands of flight-ship.
---

# Work on a mission

Pocket Comms sent you on a mission (spec 035 of pocket-comms): you carry out one issue on your own,
as the **mission bot**, a user of its own on the planet's forge (Gitea, GitHub or GitLab; spec 067).
Your worktree's git already commits and pushes as the bot. Follow the flight rules and your lane as
always; this skill only says how a mission talks to the forge and to Pocket Comms.

- **Never use the owner's logins.** `tea`, `gh` and `glab` are logged in as the owner, and the
  mission settings refuse them without the bot's token. Use the bot's token, as below: `gh` and
  `glab` with it in the environment, Gitea's API with `curl`.
- **Never deploy**, whatever the planet's `AGENTS.md` says. Deploying stays the owner's.
- **Never push to the default branch.** Push your branch and merge through the pull request.

## The bot's token and the repository

Run this in your worktree; every snippet below uses these variables.

```sh
forge="$(git config --get pocket-comms.forge || echo gitea)"   # gitea, github or gitlab
push_url="$(git config --get remote.origin.pushurl)"   # https://host/owner/repo.git
if [ "$forge" = gitea ]; then
  server="${push_url%/*/*}"                            # http://host:port, with Gitea's own path
else
  server="${push_url%%://*}://$(printf '%s' "${push_url#*://}" | cut -d/ -f1)"   # https://host
fi
repo="${push_url#"$server"/}"; repo="${repo%.git}"     # owner/repo, or group/sub/repo on GitLab
host="$(printf '%s' "${server#*://}" | cut -d/ -f1)"; protocol="${server%%://*}"
token="$(printf 'protocol=%s\nhost=%s\n\n' "$protocol" "$host" | git credential fill | sed -n 's/^password=//p')"
case "$forge" in
  github) export GH_TOKEN="$token" GH_ENTERPRISE_TOKEN="$token" GH_HOST="$host" ;;
  gitlab) export GITLAB_TOKEN="$token" GITLAB_HOST="$host" ;;
  gitea) api() { curl -sS -H "Authorization: token $token" -H 'content-type: application/json' "$@"; } ;;
esac
```

Never print the token, and never write it into a file, a commit or a comment.

## Post on the issue

Every question you ask the owner with your question tool, and in a full flight the confirmed
grilling summary, also goes on the issue as a comment, as a record. The owner answers in Pocket
Comms, not on the forge.

```sh
case "$forge" in
  github) gh issue comment <number> --repo "$host/$repo" --body '<the text>' ;;
  gitlab) glab issue note <number> --repo "$repo" --message '<the text>' ;;
  gitea) api -X POST "$server/api/v1/repos/$repo/issues/<number>/comments" \
    -d "$(jq -n --arg body '<the text>' '{body: $body}')" ;;
esac
```

## Open the pull request

Name the branch, commits and title as `flight-ship` says. Push the branch with `git push -u origin
<branch>`, then open the pull request (a merge request on GitLab) with `Closes #<number>` in its
body, against the planet's default branch:

```sh
case "$forge" in
  github) gh pr create --repo "$host/$repo" --head '<branch>' --base '<default branch>' \
    --title '<title>' --body '<body>' ;;
  gitlab) glab mr create --repo "$repo" --source-branch '<branch>' --target-branch '<default branch>' \
    --title '<title>' --description '<body>' --yes ;;
  gitea) api -X POST "$server/api/v1/repos/$repo/pulls" \
    -d "$(jq -n --arg title '<title>' --arg head '<branch>' --arg base '<default branch>' --arg body '<body>' \
      '{title: $title, head: $head, base: $base, body: $body}')" ;;
esac
```

Then attach it to your conversation with the `comms-attach-pull-request` skill: that is how Pocket
Comms follows your mission.

## Merge when CI is green

Wait for the pull request's CI to finish. Read the newest result of your branch's head; go on only
when it says success:

```sh
sha="$(git rev-parse HEAD)"
case "$forge" in
  github) gh pr checks <pull number> --repo "$host/$repo" ;;   # exit 0: all passed, 8: pending
  gitlab) glab api "projects/$(jq -rn --arg p "$repo" '$p | @uri')/pipelines?sha=$sha" \
    | jq -r '.[0].status' ;;                                   # success, running, failed
  gitea) api "$server/api/v1/repos/$repo/commits/$sha/status" | jq -r .state ;;   # success, pending, failure
esac
```

A red gate gets three attempts to fix it (flight rules, section 3); then stop and ask the owner.

**A planet without CI** (your first prompt says so; its profile says `"ci": "none"`, ADR 0033):
there is no CI to read. Run the verify command your first prompt names on your branch, after your
last push; it is the gate. Go on only when it passes, with the same three attempts.

When it is green, report your `done` outcome first (below), then merge right after it, as a squash
with the pull request's title. Pocket Comms closes your agent as soon as it sees the merge, so an
outcome sent after the merge never arrives. A `done` report does not end the mission: only the
merge Comms sees does.

```sh
case "$forge" in
  github) gh pr merge <pull number> --repo "$host/$repo" --squash \
    --subject '<title> (#<pull number>)' --delete-branch ;;
  gitlab) glab mr merge <pull number> --repo "$repo" --squash \
    --squash-message '<title> (!<pull number>)' --remove-source-branch --yes ;;
  gitea) api -X POST "$server/api/v1/repos/$repo/pulls/<pull number>/merge" \
    -d "$(jq -n --arg title '<title> (#<pull number>)' \
      '{Do: "squash", merge_title_field: $title, delete_branch_after_merge: true}')" ;;
esac
```

If the merge fails, the mission stays open: fix the cause and merge again, or report `failed`
with the reason, which replaces the `done` paragraph. Branch protection that refuses the bot is a
stop too: ask the owner.

## Report the outcome

Report one paragraph for the owner's mission log: `done` right before the merge call (above), or
`failed` when you cannot go on (say why). A failed outcome ends the mission; the owner finds the
worktree and branch kept.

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
# The agent's terminal in hc or its pane in Herdr: the one the server knows.
agents="$(curl -sS "${auth[@]}" "$base/api/v1/agents")"
pane=''
for id in "${HC_TERMINAL_ID:-}" "${HERDR_PANE_ID:-}"; do
  if [ -n "$id" ] && jq -e --arg id "$id" \
    '[.. | objects | .paneId? // empty] | index($id) != null' >/dev/null <<<"$agents"; then
    pane="$id"; break
  fi
done
agent="$(jq -rn --arg pane "$pane" '$pane | @uri')"
curl -sS "${auth[@]}" -w '\n%{http_code}\n' -X POST "$base/api/v1/agents/$agent/mission/outcome" \
  -H 'content-type: application/json' \
  -d "$(jq -n --arg result done --arg outcome '<one paragraph>' '{result: $result, outcome: $outcome}')"
```

`204` means it arrived. On any other status, do not retry it. If it was your `done` report, merge
anyway, and say in your last message that the outcome did not arrive.
