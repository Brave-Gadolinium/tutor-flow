# CI/CD and environments

The repository includes:

- `docker-compose.yml` for a local PostgreSQL + API + static web stack;
- separate API and web Dockerfiles with non-root API runtime;
- Nginx SPA fallback and baseline security headers;
- a manually triggered release workflow that packages a versioned artifact,
  requires the protected `staging` environment, and makes production an
  explicit boolean plus protected `production` environment.

The workflow deliberately does not invent a cloud provider or deploy command.
Those commands, registry credentials, database URLs and approval rules belong in
GitHub environment secrets and must be configured by the operator.
