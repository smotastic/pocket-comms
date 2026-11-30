# Plan 039 — pocket-comms: the Vesper mark

- **Spec:** [spec.md](./spec.md)
- **Status:** `Approved` — grilling of 2026-11-30, verified

## 1. Affected projects

| Path                                         | Change                                                                                                 | Tags                      |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------- |
| `apps/comms-web/public/icon.svg`             | The new mark: tile, disc, rim, lines, halo and star, each part named with `data-part`                  | `scope:comms`, `type:web` |
| `apps/comms-web/public/icon-maskable.svg`    | New: the same drawing on a full-bleed tile, scaled to 0.8 around the center (safe zone)                | `scope:comms`, `type:web` |
| `apps/comms-web/public/*.png`                | Re-rendered: `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` (180); new `icon-maskable-512.png` | `scope:comms`, `type:web` |
| `apps/comms-web/render-icons.sh`             | New: renders every PNG from its SVG with `resvg`                                                       | `scope:comms`, `type:web` |
| `apps/comms-web/public/manifest.webmanifest` | The 512 icon becomes `purpose: any`; the maskable PNG is added with `purpose: maskable`                | `scope:comms`, `type:web` |
| `apps/comms-web/src/icons.spec.ts`           | New: the manifest's icons and the mark's parts                                                         | `scope:comms`, `type:web` |

`index.html` and the service worker keep their paths (`/icon.svg`, `/apple-touch-icon.png`,
`/icon-192.png`), so they change nowhere.

## 2. Contract changes

None.

## 3. Migrations

None.

## 4. Test strategy

- Unit (`icons.spec.ts`, vitest in the web app, reading files from `public/`):
  - every icon the manifest lists exists;
  - every PNG's width and height, read from its `IHDR` header, match the manifest's `sizes`, and
    `apple-touch-icon.png` is 180 × 180;
  - exactly one icon is maskable, `icon-maskable-512.png`, and no icon mixes `any` and `maskable`;
  - `icon.svg` and `icon-maskable.svg` draw the parts of the mark (`tile`, `disc`, `rim`, `lines`,
    `halo`, `star`) in the colors of the spec, and the star is no longer cyan;
  - the maskable tile has no rounded corners, and its drawing lies inside the safe zone (the
    group's scale keeps the disc's radius within 40% of the icon).
- Visual: the PNGs are rendered by `render-icons.sh` and looked at once before the commit.
- Boundaries: no imports change; dependency-cruiser and Nx tags stay as they are.

## 5. Risks

- **Rendered PNGs drift from the SVGs** when someone edits an SVG and forgets the script. The
  script is the one documented way, named in a comment at the top of each SVG.
- **Cached icons:** installed home screen icons refresh only when the phone re-reads the
  manifest. Accepted; nothing to build.
