# Verify 040 — deploy after a failed master CI

Inputs: spec.md, plan.md, tasks.md, the constitution, `AGENTS.md`, the glossary, ADR 0020 and
the grilling confirmed on 2026-11-30 (issue #165).

## Round 1

| Id  | Severity | Where                    | Finding                                                                                                                                                                  | Fix                                                                                       |
| --- | -------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| V1  | HIGH     | spec.md §4, plan.md §4   | "The planet stays go" after a red master CI contradicts the `ci-green` preflight check, which makes the planet no-go until master is green; the criterion is untestable. | Say instead that the last-deploy check still passes (no pause, spec requirement 3).      |
| V2  | HIGH     | spec.md §4               | "A later merge waits too" holds only on a go planet; on a no-go planet a merge ends as today (spec 037), an ambiguity that changes behaviour.                              | The criterion names a go planet (master green again); §5 explains the no-go case.         |
| V3  | LOW      | spec.md §3.6, plan.md §1 | The spec says the mission's card, the plan its sheet in Mission Control.                                                                                                  | Kept: the sheet is the card's open view; the plan names the component.                   |

## Round 2

No CRITICAL or HIGH finding remains. V3 stays as LOW.

## Coverage

| Requirement                                | Tasks    |
| ------------------------------------------ | -------- |
| 1 Failed master CI waits for the owner     | T01, T04 |
| 2 Unfinished master CI waits for the owner | T01, T04 |
| 3 No fix issue, pause or re-run            | T01      |
| 4 A later merge ships with it              | T01      |
| 5 The owner's Deploy from master's head    | T01      |
| 6 The link to the failed run               | T02, T03 |

Every acceptance criterion has a test named in the plan's test strategy and the tasks' gates. No
grilling drift, no migration, no ADR needed (a change within ADR 0020's decision, recorded in its
consequence by T04). Glossary: no _Avoid_ word in the spec or plan.
