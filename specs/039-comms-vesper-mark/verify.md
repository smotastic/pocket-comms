# Verify 039 — pocket-comms: the Vesper mark

- **Inputs:** spec.md, plan.md, tasks.md, the constitution, `AGENTS.md`, the glossary, the
  grilling of 2026-11-30 (issue #116). No ADR.
- **Rounds:** 2. Round 1 found no CRITICAL or HIGH finding; the language drift (V01, V02) was fixed
  in round 1, and round 2 found nothing new.

## Findings

| Id  | Severity | Where         | Finding                                                                                                                                                      | Fix                                 |
| --- | -------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| V01 | MEDIUM   | spec 1, 3, 4  | "Message lines": the glossary lists _message (unqualified)_ under Avoid.                                                                                     | Renamed to "text lines".            |
| V02 | MEDIUM   | spec 2, 3, 4  | "Push notification": the glossary's term is **Notification** and avoids _push_ as a noun.                                                                    | Renamed to "notification".          |
| V03 | LOW      | spec R1       | "Faint" rim and "soft" halo are visual words with no number; the chosen sketch (direction C) is their reference, and the drawing is looked at before commit. | None.                               |
| V04 | LOW      | sketch vs. R1 | In the sketch the rim arc sat slightly inside the disc; the spec places it on the disc's lower edge, which is what the sketch meant to show.                 | None; the drawing follows the spec. |
| V05 | LOW      | tasks T03     | T03 serves no single requirement; it carries the status and the local gates.                                                                                 | None.                               |

## Coverage

| Requirement | Tasks    |
| ----------- | -------- |
| R1          | T01      |
| R2          | T01      |
| R3          | T01, T02 |
| R4          | T02      |
| R5          | T01, T02 |

| Acceptance criterion            | Proven by                                                                     |
| ------------------------------- | ----------------------------------------------------------------------------- |
| Each icon shows the new mark    | `icons.spec.ts` (SVG parts), the PNGs rendered from them by `render-icons.sh` |
| Manifest icons, sizes, maskable | `icons.spec.ts`                                                               |
| Round mask keeps the drawing    | `icons.spec.ts` (safe zone)                                                   |
| Notification shows the mark     | `service-worker.spec.ts` (path `/icon-192.png`), the 192 icon re-rendered     |
