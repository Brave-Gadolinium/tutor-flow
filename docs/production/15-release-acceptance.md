# Release acceptance

## Automated evidence

- [x] `npm run typecheck`
- [x] `npm test` - 18 files, 79 tests
- [x] `npm run build`
- [x] `npm run bundle:check`
- [x] `npm run test:e2e` - 13 tests passed locally
- [x] axe accessibility scenarios and responsive overflow checks
- [x] `docker compose config`
- [x] `git diff --check`
- [x] `npm audit --audit-level=high` in CI workflow

## Operational acceptance before production

- [ ] Configure managed PostgreSQL, object storage, email delivery, shared rate
  limiter, log/error/metrics destinations and GitHub environments.
- [ ] Run migrations against staging and verify `/readyz`.
- [ ] Run API integration/E2E flows against staging PostgreSQL, including IDOR,
  auth recovery and idempotent reward retry.
- [ ] Execute an encrypted backup and an isolated restore drill; record actual
  RPO/RTO.
- [ ] Run a manual mobile/zoom/screen-reader review and obtain teacher UI signoff.
- [ ] Configure the protected production deploy command, rollback target and
  release owner; then run the release workflow with explicit approval.

The repository is a production-oriented release candidate, not evidence that a
production environment has already been deployed. The unchecked items require
external infrastructure and operator credentials.
