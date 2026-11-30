# Spec 039 — pocket-comms: the Vesper mark

- **Status:** `Done` — grilling of 2026-11-30, verified; built in this pull request
- **Grilling:** confirmed by the owner on 2026-11-30 (issue #116)
- **Reference:** direction C of the
  [Comms Mark Directions](https://claude.ai/code/artifact/830a7d39-ffb1-4fc6-b616-14674ac6ee87)
  page, chosen by the owner.

## 1. Problem / intent (WHY)

The app's icon took Vesper's colors with design kit 0.37.4, but its drawing still is the flat
Polaris-era mark: three text lines and a cyan dot. Vesper gives every pocket app character
through its skies, its sunset star and its planets. The owner wants the Comms mark to belong to
Vesper while staying recognisable: the same text lines on the same plum disc, finished with
Vesper's details.

## 2. Scope

- **In scope:**
  - The new mark: today's drawing tuned to Vesper.
  - Every icon file the web app ships: the browser icon, the manifest icons, the home screen icon
    on iOS, the icon of a notification, and a new maskable icon.
  - The manifest's icon list.
- **Out of scope:**
  - A logo or wordmark inside the app.
  - The Constellation landmark and anything else in the design kit.
  - The manifest's names and colors, and the `theme-color` metas.

## 3. Requirements (WHAT)

1. **The mark.** On a rounded Dusk tile (`#130b26`), a plum disc (`#2a1350`) carries three
   sunset-orange (`#ffb36b`) text lines of falling length, as today. The cyan dot at the end of
   the last line becomes a **sunset star**: a sun-glow (`#ffc98a`) dot with a soft halo of the same
   color. A faint hot-pink (`#ff4f8b`) **planet rim** lights the lower edge of the disc.
2. **One mark in both themes.** The mark is the same in Dusk and Dawn; its tile is always Dusk, as
   every pocket app's icon is.
3. **Placements.** The mark is shown by:
   - the browser icon, a scalable drawing;
   - the manifest's icons of 192 and 512 pixels;
   - the home screen icon on iOS, 180 pixels;
   - the icon of a notification, which is the 192 pixel icon;
   - a **maskable** icon of 512 pixels: the tile fills the square to its edges, and the drawing sits
     inside the safe zone, so a phone's mask never cuts it.
4. **The manifest** lists the scalable icon, the 192 and 512 pixel icons for any use, and the
   maskable icon for masking only. The rounded 512 pixel icon is no longer offered as maskable.
5. **One source.** Every pixel icon is rendered from its scalable drawing, so the two never differ.

## 4. Acceptance criteria

- Given the web app's icon files, when they are opened, then each shows the new mark: the three
  text lines, the sunset star with its halo, and the pink rim.
- Given the manifest, when its icons are read, then every listed file exists, every pixel icon has
  the size the manifest declares, and exactly one icon is maskable: the full-bleed 512 pixel icon.
- Given an Android home screen with a round mask, when the app is installed, then the drawing is
  whole inside the mask.
- Given a notification, when it arrives, then it shows the new mark.

## 5. Notes

- The colors are Vesper's Dusk values (spec 022 of pocket-factory): ground, the sky's planet
  shade, label orange, sun glow and the streak pink.
- The maskable safe zone is the centered circle of 40% radius of the icon (W3C Web App Manifest).
