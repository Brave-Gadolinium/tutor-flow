# Критерии приёмки

## Production gate

- 0 открытых P0 и P1.
- Auth/session/authorization verified server-side for every protected resource.
- Data survives refresh, clean device restore and supported multi-device flow.
- Profile -> lesson -> homework -> teacher review -> reward passes E2E.
- No critical flow renders router/dev error or loses user input.
- Attachments are actually persisted or the product explicitly removes the attachment promise.
- No document horizontal overflow on approved viewport matrix.
- Axe baseline is clean and manual keyboard/screen-reader smoke is complete.
- Browser matrix and performance budgets are documented and green.

## Per-issue acceptance

| Issue | Acceptance |
|---|---|
| ARCH-001 | Direct URL and role manipulation cannot bypass server permission; 401/403 states are usable |
| DATA-001 | Restore on clean device is verified; migrations and failure states are observable |
| FLOW-001 | CTA opens lesson or supported next screen on click and refresh |
| FUNC-001 | File reaches teacher review after reload with metadata/content |
| RESP-001 | `scrollWidth <= clientWidth` at 320/360/390/768 and controls are reachable |
| ERR-001 | Branded 404 and runtime error boundary render safe recovery actions |
| PERF-001 | No zero-size chart warnings; bundle budgets pass in CI |
| A11Y-001 | Search/filter accessible names are announced and tested |
| ERR-002 | Failed calendar mutation shows reason and retry; state reverts correctly |
| IA-001 | Approved role IA/glossary and usability evidence |
| A11Y-002 | Heading outline is sequential |
| UI-001 | Pluralization renders correctly for 1, 2/3/4, 5+ |
| QA-001 | Supported browser/device matrix green with artifacts |

## Definition of Done for the audit

The audit deliverables are complete: inventory, roles, routes, flows, UX/UI/accessibility/performance/responsive findings, issue register, evidence, scores, coverage, roadmap, backlog, acceptance criteria, limitations and release verdict are documented.
