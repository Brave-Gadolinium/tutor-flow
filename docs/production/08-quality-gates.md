# Test strategy and quality gates

The repository now has a repeatable CI workflow in
`.github/workflows/quality.yml`.

Every pull request and push to the production branch family runs:

- frontend and backend TypeScript checks;
- the Vitest unit suite;
- the Vite production build;
- `npm audit --audit-level=high`;
- whitespace validation with `git diff --check`;
- Playwright E2E specs with Chromium, including accessibility and responsive
  scenarios already present under `e2e/`.

API/database integration tests and a real PostgreSQL service are the next
quality-gate expansion. Until a CI PostgreSQL service is configured, the
database migration must be smoke-tested in staging rather than considered
covered by this workflow.
