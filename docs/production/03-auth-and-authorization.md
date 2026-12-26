# Authentication and authorization

## Implemented server controls

- Passwords use Node `scrypt` with a random salt and constant-time comparison.
- Sessions use random opaque tokens; only SHA-256 token hashes are stored in
  PostgreSQL.
- The session cookie is `HttpOnly`, `SameSite=Lax`, path-scoped and `Secure` in
  production.
- Registration, login, refresh, logout, email confirmation and password reset
  endpoints validate input with Zod and return stable error codes.
- Login, registration and reset requests have an in-process per-client rate
  limit. A production deployment must use a shared limiter (Redis or the edge)
  when more than one API instance is running.
- Teacher student queries always include `teacher_id = authenticated_user_id`.
  Admin access is explicit; student users cannot access teacher endpoints.
- Request IDs are returned on every API response and are ready to be written to
  the audit log in the mutation layer.

## Email delivery boundary

The database stores short-lived confirmation and password-reset token hashes,
but this repository does not send email. The email provider adapter must deliver
the raw token without persisting it, and production login remains blocked until
`email_confirmed` is true.

## Known deployment constraint

The in-process rate limiter is safe for a single instance and is intentionally
small. Before horizontal scaling, replace it with a shared Redis/edge limiter;
the API contract does not need to change.
