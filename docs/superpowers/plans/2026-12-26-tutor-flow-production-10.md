# Tutor Flow production 10/10 execution plan

## Source of truth

The user's production roadmap is the specification. No separate product
specification was supplied; decisions that fill gaps are recorded in the
production scope document.

## Tasks and commits

1. Production boundaries and release criteria - `docs/production/01-scope.md`.
2. Backend foundation - TypeScript HTTP service, PostgreSQL migrations, API v1,
   validation, pagination and health/readiness endpoints.
3. Authentication and authorization - secure sessions, password hashing,
   roles, resource ownership checks, rate limiting and audit events.
4. Unified application shell - explicit teacher/student shells and protected
   routing without changing teacher workflows beyond the shared shell contract.
5. UI foundation - shared tokens and reusable responsive states/components.
6. Reliable mutations - transactions, idempotency keys and conflict handling
   for rewards, homework and lesson completion.
7. Files and data portability - validated upload contracts, import preview,
   export and operation records.
8. Test pyramid and quality gates - backend tests, API tests, critical E2E and
   CI checks.
9. Accessibility - WCAG-oriented keyboard, focus, labeling and reduced-motion
   coverage.
10. Performance - route chunks, stable loading states and bundle budgets.
11. Observability - structured logs, request IDs, metrics hooks and error
    reporting contracts.
12. CI/CD and environments - local/staging/production workflows, approvals,
    migrations, smoke checks and rollback metadata.
13. Security baseline - headers, CORS allowlist, upload constraints, dependency
    scanning and security review checklist.
14. Backup and recovery - PostgreSQL backup/restore scripts, RPO/RTO and
    incident runbook.
15. Release acceptance - production checklist, smoke suite and handoff docs.

## Global constraints

- Work on `feat/production-10-baseline`, never on `main`.
- Preserve the user's dirty worktree in the original checkout.
- Every completed task gets its own commit and is pushed to the remote branch.
- No production credentials, deployment or production data changes are allowed.
- Backend functionality must be implemented with tests before production code.
- Existing frontend tests/build must remain green unless a documented ruling
  explains a baseline problem.

## Acceptance evidence

For every task, record the exact test/check command and result in the execution
ledger. The final report must distinguish implemented behavior, assumptions,
checks and infrastructure limitations.
