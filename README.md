# Tutor-Flow

A production-oriented tutoring workspace for students, lessons, schedules,
payments, reminders and learning progression.

## Purpose

Tutor-Flow is designed as a practical local-first planning tool for tutors. It keeps the main workflow visible and separates pages, domain models, services, and UI components.

## Main capabilities

- Student directory and student details
- Calendar with lesson scheduling
- Lesson forms and occurrence tracking
- Dashboard and analytics views
- Billing and payment status models
- Reminder and notification flow
- Local backup and restore helpers
- Automated service tests
- TypeScript API foundation with PostgreSQL migrations, secure sessions and
  server-side role/ownership checks
- Docker Compose local environment and protected release workflow

## Stack

- React 19
- TypeScript
- Vite
- Zustand
- Dexie and IndexedDB
- React Router
- FullCalendar
- Recharts
- Vitest and Testing Library

## Structure

- `src/app/` - application shell, routing, providers, and UI state
- `src/entities/` - domain models
- `src/features/` - lesson and student workflows
- `src/pages/` - calendar, dashboard, analytics, settings, and student pages
- `src/shared/services/` - scheduling, billing, reminders, analytics, and backup services
- `src/shared/db/` - local database bootstrap
- `src/test/` - automated tests
- `backend/` - API, auth, migrations, observability and reliable mutations
- `docker/` - provider-neutral API/web images and security headers

## Run locally

```powershell
npm install
npm run dev

# API + PostgreSQL + web containers
docker compose up --build
```

## Test and build

```powershell
npm test
npm run build
npm run typecheck
npm run bundle:check
npm run test:e2e
```

## Status

Release candidate with a local Dexie cache, a PostgreSQL-backed API foundation,
server-side auth/permissions, CI quality gates and operational runbooks.

## Limitations and next steps

- Legacy frontend workflows still use the local Dexie cache; full migration of
  every feature to the API and conflict-aware sync is not complete.
- Payment and self-employment flows are application models, not financial or tax integrations.
- Configure managed infrastructure, email/object storage/error tracking and run
  the release acceptance checklist before production use.
