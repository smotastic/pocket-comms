---
name: flight-spec
description: Write a feature's spec.md from the owner's confirmed grilling, in the instance's flight archive. The second step of a full flight under the flight rules; fixes, refactors, docs and chores fly the hop lane and need no spec.
---

# flight-spec — Write the spec

Write `<planet>/NNN-slug/spec.md` in the **flight archive** from the confirmed grilling summary.
The flight archive is the one repository of this Pocket Comms instance that holds every planet's
specs, plans, tasks and verify findings (ADR 0023 of pocket-comms). Never write them to the
planet's `specs/`.

## Get the checkout

Run this in the planet's worktree. `flight-plan`, `flight-tasks`, `flight-verify`,
`flight-implement` and `flight-ship` use the same variables. Shell variables do not survive
between commands, so run this first block again, in the planet's worktree, before every later
block.

```sh
worktree="$(git rev-parse --show-toplevel)"
planet="$(basename "$(git remote get-url origin)" .git)"
archive="$worktree.flight-archive"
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
archive_url="$(curl -fsS "${auth[@]}" "$base/api/v1/flight-archive" | jq -r '.url // empty')"
```

When `archive_url` is empty (the instance names no flight archive, or Pocket Comms did not
answer), stop and ask the owner where the artifacts go (flight rules, section 5). Never fall back
to the planet's `specs/`.

The checkout lives beside the worktree, outside it, so the planet's checks never see it. Clone it
once with the worktree's git identity and credentials, so it pushes as the planet does (a
mission's agent as the mission bot):

```sh
if [ ! -d "$archive/.git" ]; then
  helpers=(); while IFS= read -r h; do helpers+=(-c "credential.helper=$h"); done < <(git config --get-all credential.helper)
  git "${helpers[@]}" clone -q "$archive_url" "$archive"
  git -C "$archive" config --unset-all credential.helper || true
  git config --get-all credential.helper | while IFS= read -r h; do git -C "$archive" config --add credential.helper "$h"; done
  git -C "$archive" config user.name "$(git config user.name)"
  git -C "$archive" config user.email "$(git config user.email)"
fi
git -C "$archive" pull -q --rebase --autostash
git -C "$archive" remote set-head origin --auto >/dev/null
default="$(git -C "$archive" symbolic-ref --short refs/remotes/origin/HEAD | sed 's#^origin/##')"
```

When `default` is empty (the flight archive has no commit yet) or is `main` or `master`, stop
and ask the owner: a flight archive starts with a README commit, and its default branch is never
`main` or `master`, the names mission agents may never push to (ADR 0023).

Every later block starts with `: "${archive:?}" "${planet:?}" "${default:?}"`, so it stops when
a variable is empty instead of running git in the planet's worktree.

## Rules

- Take the next number of this planet: the highest `$archive/$planet/NNN-*` plus 1, zero-padded
  to 3 digits (`001` for a planet's first flight). Numbers count per planet.
- Copy [`spec-template.md`](spec-template.md) by hand to `$archive/$planet/NNN-slug/spec.md`;
  there is no generator.
- Define WHAT and WHY, never HOW.
- Every decision of the grilling lands in the spec; nothing new is invented. A gap the grilling
  left open that changes behaviour is a stop (flight rules, section 3): ask, do not guess.
- Leave no open questions behind.
- The status stays `Draft` until `flight-verify` passes. Nothing is pushed before that.

Then continue with `flight-plan`.
