---
name: flight-ship
description: Name branches, commits and pull requests, open the pull request, see CI green, merge, and deploy where the planet allows it. The last step of both lanes under the flight rules; use it before creating a branch, before every commit and before opening a pull request.
---

# flight-ship — Ship it

## Names

| Object             | Shape                                   | Example                                 |
| ------------------ | --------------------------------------- | --------------------------------------- |
| Branch             | `<type>/<kebab-case-description>`       | `feat/bookmark-search`                  |
| Commit subject     | `<type>(optional-scope): <description>` | `fix(bookmarks): reject duplicate tags` |
| Pull request title | the same as a commit subject            | `feat(bookmarks): add full-text search` |

Types: `feat` (behaviour a user or caller can observe) · `fix` · `refactor` · `test` · `docs`
(documentation, specs, agent instructions) · `ci` · `build` · `chore`.

- The description is imperative, starts lowercase and has no trailing period. The scope is a
  lowercase technical area, never an issue number. `!` after type or scope marks a breaking change.
- If one diff does two things, make two commits.
- Validate before the object exists with the `conventions` command of the planet profile, the
  `json mission-control` block of its `AGENTS.md` (such as `pnpm validate:conventions`); skip it
  when the profile names none:

  ```bash
  <conventions> --branch '<name>'
  printf '%s' "$subject" | <conventions> --commit -
  <conventions> --title '<title>'
  ```

## Pull request

1. Push only to `origin` (Gitea; a GitHub copy is a mirror). Never `--no-verify`.
2. Open it with `tea` (`gh` does not work on Gitea); add `--login <name> --repo <owner>/<repo>`
   when `tea` matches no login:

   ```bash
   tea pulls create --head '<branch>' --base master --title '<title>' --description-file body.md
   ```

   The body has `## TL;DR`, `## Impact` (migrations, breaking changes, risks, follow-ups, the
   MEDIUM and LOW findings of `verify.md`) and `## Links` (spec, ADR, issue; `Closes #N` on a
   mission). In a full flight, name the spec by its place in the flight archive,
   `<planet>/NNN-slug`. Do not list the checks you ran.

3. Attach it to your conversation with the `comms-attach-pull-request` skill.
4. In a full flight, the flight archive gets the result right before the merge (below).
5. Before you finish, check what you learned in this work and keep it with the `comms-notes`
   skill, or decide that nothing is worth a note.

## CI and merge

- Wait for CI. When it is red, fix the cause test-first and push again; after three failed
  attempts, stop (flight rules, section 3).
- In a full flight, right before the merge, set the spec's status to `Done` in the flight
  archive's checkout, push it with the ticked `tasks.md`, and remove the checkout (variables as
  `flight-spec` sets them up):

  ```sh
  : "${archive:?}" "${planet:?}" "${default:?}" &&
    git -C "$archive" commit -am "docs($planet): finish NNN-slug" &&
    git -C "$archive" pull -q --rebase &&
    (cd "$archive" && git push origin "$default") &&
    [ -z "$(git -C "$archive" log --oneline "origin/$default..HEAD")" ] &&
    rm -rf "$archive"
  ```

  When any step fails, the checkout stays: fix the cause and run the block again. Never remove a
  checkout with commits that are not pushed.

- When CI is green and no stop of the flight rules is open, squash-merge. The title becomes the
  commit on the default branch:

  ```bash
  tea pulls merge <number> --style squash --title '<title>'
  ```

- A branch behind the default branch is updated by merging the default branch into it, never by
  force-pushing a rebase that someone else may have pulled.

## Deploy

Deploy only when the planet profile names a `deploy` recipe with a health check and a rollback
(`pocket-cloud`: pocket-cloud's `scripts/deploy.sh`, as its `AGENTS.md` describes). Then follow it
after the merge: deploy, run the health check, and roll back if it
fails; a rollback is reported to the owner. Without such a recipe, the flight ends at the merge:
tell the owner what merged and that the deploy is theirs.
