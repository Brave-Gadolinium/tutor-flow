# Observability

The API emits one JSON log per completed request with request ID, method, route,
status and duration. `GET /metrics` exposes in-process request totals and 5xx
counts for liveness checks and a scrape adapter.

These are intentionally provider-neutral primitives. Production should forward
stdout to a structured log collector, connect an error tracker through an
environment-configured adapter, and scrape metrics from each instance or a
shared metrics backend. `/healthz` is liveness; `/readyz` includes PostgreSQL.
