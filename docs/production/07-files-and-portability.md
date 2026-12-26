# Files and data portability

The backend now has a narrow upload/import/export contract:

- uploads are limited to 10 MiB and an explicit PDF/JPEG/PNG/WebP MIME
  allowlist;
- filename extensions must agree with the MIME type;
- storage keys are generated UUIDs and never use user-provided filenames;
- exports carry a schema version and timestamp so imports can be validated
  before a write transaction.

The repository does not contain a provider credential or an antivirus engine.
Production wiring must stream the validated file to object storage, scan it
before marking it available, issue short-lived signed URLs and apply a retention
policy. Large/resumable uploads remain P1.
