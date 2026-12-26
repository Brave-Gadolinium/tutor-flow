# Security policy

## Baseline

- Secrets belong in environment/secret storage and never in this repository.
- Production requires `DATABASE_URL` and uses Secure, HttpOnly, SameSite cookies.
- API CORS is an explicit allowlist; request bodies are bounded and uploads use
  a MIME/size allowlist.
- SQL access uses parameterized queries and resource queries include ownership
  predicates.
- The API emits CSP, HSTS in production, frame/content-type/referrer headers,
  request IDs and audit rows for critical reward mutations.
- CI runs `npm audit --audit-level=high`.

## Review checklist

Before a production release review XSS, CSRF, IDOR, broken access control, SQL
injection, upload scanning, cookie flags, CORS/CSP, dependency alerts and secret
exposure. A security incident must rotate sessions/credentials, preserve logs,
and follow the recovery runbook under `docs/production/14-backup-recovery.md`.
