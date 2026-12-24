# Tutor-Flow

A frontend application for organizing tutoring work: students, lessons, schedules, payments, reminders, and analytics in one workspace.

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

## Run locally

```powershell
npm install
npm run dev
```

## Test and build

```powershell
npm test
npm run build
```

## Status

Active frontend prototype with a local-first data model and test coverage for core services.

## Limitations and next steps

- Data is stored locally in the browser; there is no production backend or account system.
- Payment and self-employment flows are application models, not financial or tax integrations.
- Add authentication, encrypted synchronization, and a deployment configuration before production use.
- Add sanitized demo data and end-to-end browser tests.
