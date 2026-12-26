# Backend foundation

The repository now contains a provider-neutral TypeScript API service under
`backend/`.

## Runtime contract

- `GET /healthz` is a liveness check and does not require PostgreSQL.
- `GET /readyz` checks the database connection with `SELECT 1`.
- `GET /api/v1/meta` exposes the API version and runtime environment.
- Unknown API routes return a stable JSON error envelope and a request ID.
- CORS only reflects origins listed in `CORS_ORIGINS`.
- Request bodies are JSON and are limited to 1 MiB at the HTTP boundary.
- `backend/src/db/migrations/001_initial.sql` is repeatable and creates the
  production v1 tables and indexes.

## Local commands

```powershell
npm run backend:build
npm run db:migrate
npm run backend:start
```

`DATABASE_URL` is mandatory in production. The development default points at a
local PostgreSQL instance and must not be used for production data.

## Data model baseline

The first migration defines users, sessions, student ownership, lessons,
homework, reward transactions and audit logs. Foreign keys and database checks
enforce ownership relationships and valid statuses. `reward_transactions` has a
per-teacher idempotency key constraint; the service layer in later stages will
wrap balance-changing operations in transactions.
