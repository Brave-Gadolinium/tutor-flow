# Tutor Flow - production scope

## Production v1 boundary

Production v1 is an online-first multi-device application for tutors and their
students. The browser may keep a local cache for continuity, but the server is
the source of truth for shared data and all business-critical mutations.

### Users and roles

- `teacher` - manages students, lessons, courses, homework, rewards and reports.
- `student` - sees only the assigned learning profile, lessons, homework and
  rewards.
- `admin` - support and operational access with an explicit audit trail.

An account has one primary role in v1. A teacher can have many students, but a
student is bound to an explicit teacher relationship. Role changes are an admin
operation and invalidate active sessions.

### Included in P0

- Registration, login, logout, session refresh, email-confirmation and password
  recovery integration points.
- Server-side authorization for teacher, student and admin actions.
- PostgreSQL-backed API v1 with versioned routes, migrations, validation,
  pagination and filtered lists.
- Students, lessons, homework, courses, progress, achievements, rewards,
  settings and audit records.
- Idempotency for critical mutations and transactions for balance-changing
  operations.
- Responsive teacher and student shells using shared UI tokens and states.
- Local cache with retryable synchronization for supported mutations; the server
  remains authoritative after a conflict.
- Automated checks, staging deployment workflow, health checks, observability
  hooks, backup/restore runbook and rollback procedure.

### Explicitly deferred

- P1: visual regression suite, richer analytics, resumable large uploads,
  extended import/export tooling, offline mutation queue for every legacy
  feature, notifications and detailed audit UI.
- P2: native/PWA packaging, push notifications, payments, calendar integrations,
  team accounts, white-labeling and additional roles.

## Mandatory user scenarios

1. Teacher registers, confirms the account, signs in and recovers a lost
   password.
2. Teacher creates a student, schedules a lesson and sees the lesson on another
   device.
3. Teacher creates homework; the student sees it, submits it and receives the
   teacher's review.
4. Teacher closes a lesson and awards a reward exactly once, including after a
   network retry.
5. Student buys an item only when the balance is sufficient; the balance never
   becomes negative.
6. A teacher cannot read or mutate another teacher's student, lesson or course
   by changing an identifier in a URL.
7. An authenticated user can refresh a session, log out all sessions and regain
   access after a transient network failure without losing acknowledged data.
8. Operations can inspect request IDs, health checks and audit records, restore
   a backup and roll back the application version.

## Release readiness criteria

The release is ready only when all of the following are true:

- backend, PostgreSQL and migrations run in local and staging environments;
- authentication and every API permission check are covered by tests;
- critical mutations are transactional and idempotent;
- frontend passes typecheck, lint, unit/integration/E2E/accessibility checks and
  production build;
- responsive checks cover 390, 768, 1024, 1440 and 1920 px;
- error reporting, structured logs, request IDs and health endpoints are wired;
- backups have a documented RPO of 15 minutes and RTO of 1 hour, with a tested
  restore procedure;
- staging smoke tests pass and production deployment requires an explicit
  approval step;
- the release has a version, rollback target and an owner;
- teacher UI changes are limited to the approved shell and foundation work.

## Deployment boundary

This repository will contain provider-neutral Docker and CI/CD definitions.
Actual production credentials, DNS, managed PostgreSQL, object storage,
monitoring destinations and email provider configuration are environment-owned
and are not committed or changed by this implementation. Production deployment
will remain a manual approval step in CI.
