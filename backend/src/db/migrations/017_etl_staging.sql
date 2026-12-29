-- T15.3 фаза B: неизменяемая область предварительного переноса. Это ещё НЕ
-- рабочие таблицы доменов: строки нельзя показывать ученикам или считать перенесёнными.
CREATE TABLE IF NOT EXISTS etl_import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  source_sha256 char(64) NOT NULL,
  fingerprint char(64) NOT NULL,
  source_bytes integer NOT NULL CHECK (source_bytes > 0),
  exported_at timestamptz NOT NULL,
  status varchar(24) NOT NULL CHECK (status IN ('staged','staged_with_warnings')),
  total_rows integer NOT NULL CHECK (total_rows > 0),
  counts jsonb NOT NULL,
  report jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (teacher_id, source_sha256)
);
CREATE TABLE IF NOT EXISTS etl_staged_rows (
  batch_id uuid NOT NULL REFERENCES etl_import_batches(id) ON DELETE RESTRICT,
  table_name varchar(40) NOT NULL,
  legacy_key text NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  payload jsonb NOT NULL,
  PRIMARY KEY (batch_id, table_name, legacy_key),
  UNIQUE (batch_id, table_name, ordinal)
);
CREATE INDEX IF NOT EXISTS etl_staged_rows_batch_table_idx ON etl_staged_rows(batch_id, table_name);
CREATE OR REPLACE FUNCTION etl_staging_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ETL staging is append-only' USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS etl_batches_no_change ON etl_import_batches;
CREATE TRIGGER etl_batches_no_change BEFORE UPDATE OR DELETE ON etl_import_batches
FOR EACH ROW EXECUTE FUNCTION etl_staging_append_only();
DROP TRIGGER IF EXISTS etl_rows_no_change ON etl_staged_rows;
CREATE TRIGGER etl_rows_no_change BEFORE UPDATE OR DELETE ON etl_staged_rows
FOR EACH ROW EXECUTE FUNCTION etl_staging_append_only();
