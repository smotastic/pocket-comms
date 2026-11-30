# Tasks 040 — deploy after a failed master CI

- **Plan:** [plan.md](./plan.md)

Each task is small and independently testable, a vertical slice where possible. Tick its checkbox
in the task's own commit.

- [x] **T01** — A failed or unfinished master CI after a merge waits for the owner's Deploy
      instead of ending `not-deployed`; a later merge ships with it; the owner's Deploy then plans
      from master's head and deploys once its CI is green.
  - Serves: 1, 2, 3, 4, 5
  - Gate: `missions.use-case.spec.ts` (red CI → `awaiting-deploy` with the reason, no fix issue,
    no pause; 60 minutes → `awaiting-deploy`; later merge waits too and one Deploy ships both;
    Deploy with a green head tags and deploys); `pnpm verify:local`.

- [x] **T02** — The failed master CI run's link: Gitea's commit status answers the failing
      status's `target_url`; the mission keeps it as `ciRun` (missions file, DTO, contract) after a
      merge and after an owner's Deploy that waits again, and loses it when it is queued.
  - Serves: 6
  - Gate: `http.spec.ts` (link read from `statuses[]`, none without one), `file-store.spec.ts`
    (round trip), `missions.use-case.spec.ts` (link kept and cleared); `pnpm verify:local`.

- [x] **T03** — The waiting mission's card and its sheet in Mission Control link to the master CI run when `ciRun` is
      there.
  - Serves: 6
  - Gate: `mission-control.spec.tsx`; `pnpm verify:local`.

- [x] **T04** — Docs: spec 037 requirement 17 and ADR 0020's master CI consequence point to
      spec 040; the spec's and plan's status say done.
  - Serves: 1, 2
  - Gate: `pnpm format:check` (or `pnpm verify:local`).
