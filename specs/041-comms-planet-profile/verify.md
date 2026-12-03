# Verify 041 — pocket-comms: the planet profile

- **Inputs:** spec.md, plan.md, tasks.md, ADR 0022, the constitution, AGENTS.md, GLOSSARY.md and
  the grilling summary confirmed on 2026-12-03 (issue #173).
- **Result:** approved after one round of fixes; no CRITICAL or HIGH finding remains.

## Findings

| Id  | Severity | File and line            | Finding                                                                                                                                                         | Fix                                                                                           |
| --- | -------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| V1  | HIGH     | plan.md, application row | The rule "only manual on an unsupported forge" sat in the use case; the constitution puts business logic in the domain.                                         | Fixed: `levelAllowed` in the domain, the use case only reads the origin and maps the refusal. |
| V2  | HIGH     | spec.md, requirement 9   | The spec said the page offers only manual; the plan also shows the stored level when it is another (requirement 10), a contradiction.                           | Fixed: requirement 9 names the stored level.                                                  |
| V3  | LOW      | spec.md, requirement 5   | "Its origin is not a repository URL." is a wording the grilling did not name, for an origin with no host to read; it follows from "the forge is not supported". | Kept.                                                                                         |
| V4  | LOW      | GLOSSARY.md              | "Forge" and "instance" are used in prose but not in the glossary; the grilling added only Planet profile.                                                       | Kept; a later glossary hop may add them with roadmap step 9.                                  |
| V5  | MEDIUM   | plan.md, risks           | Every other pocket planet turns no-go until it declares `verify` (and `deploy`); accepted in the grilling.                                                      | Kept; the pull request lists the hops.                                                        |

## Coverage

| Requirement                              | Tasks    |
| ---------------------------------------- | -------- |
| 1, 2, 3 (the profile)                    | T01      |
| 4 (verify-command)                       | T02      |
| 5 (forge)                                | T03      |
| 6 (deploy-recipe)                        | T04      |
| 7 (go and effective level)               | T02, T03 |
| 8, 9, 10 (unsupported forge)             | T05      |
| 11, 12 (instance configuration)          | T06      |
| 13, 14, 15 (flight skills)               | T07      |
| 16, 17, 18 (pocket-comms, glossary, ADR) | T08      |
| all                                      | T09      |
