# Security baseline

Security headers, production environment validation and secure cookie behavior
are covered by automated tests. The API uses parameterized SQL, explicit role
guards, ownership predicates, bounded JSON/upload inputs and a rate limit on
credential endpoints.

Remaining operator controls are documented rather than guessed: a shared rate
limiter is needed for horizontal scaling, email delivery must use a trusted
provider, and dependency updates must keep the audit gate green.
