# Tasks 039 — pocket-comms: the Vesper mark

- **Plan:** [plan.md](./plan.md)

Each task is small and independently testable, a vertical slice where possible. Tick its checkbox
in the task's own commit.

- [x] **T01** — The new mark in `icon.svg`, the rendering script, and the re-rendered
      `icon-192.png`, `icon-512.png` and `apple-touch-icon.png`
  - Serves: 1, 2, 3 (browser, 192, 512, iOS and notification icons), 5
  - Gate: `icons.spec.ts` proves the mark's parts and colors and each PNG's size;
    `pnpm nx test comms-web`

- [x] **T02** — The full-bleed maskable icon (`icon-maskable.svg`, `icon-maskable-512.png`) and
      the manifest's icon list
  - Serves: 3 (maskable), 4, 5
  - Gate: `icons.spec.ts` proves every listed icon exists at its size, exactly one icon is
    maskable, and its drawing lies in the safe zone; `pnpm nx test comms-web`

- [x] **T03** — The spec's status, and the local gates
  - Serves: all
  - Gate: `pnpm verify:local`
