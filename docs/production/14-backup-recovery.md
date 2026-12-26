# Backup and recovery runbook

## Targets

- RPO: 15 minutes or better through managed PostgreSQL point-in-time recovery.
- RTO: 1 hour for a documented incident with an on-call operator.
- Backup copies: encrypted, access-controlled and stored outside the primary
  database host.
- Restore drill: at least monthly into an isolated database, followed by
  migration and `/readyz` smoke checks.

## Commands

```powershell
$env:DATABASE_URL = "postgres://..."
node scripts/backup-postgres.mjs backups/tutor-flow-YYYYMMDD.dump

$env:CONFIRM_RESTORE = "YES"
node scripts/restore-postgres.mjs backups/tutor-flow-YYYYMMDD.dump
```

The restore wrapper refuses to run without `CONFIRM_RESTORE=YES` and a backup
path. Never point it at production without an approved incident/change record.
After restore, run migrations, verify `/readyz`, execute smoke flows and record
the actual RPO/RTO.
