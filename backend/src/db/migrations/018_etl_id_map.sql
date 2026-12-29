-- T15.3 фаза C: стабильное соответствие legacy-ключей и серверных UUID.
-- Записи неизменяемы; повтор преобразования обязан найти ту же карту.
CREATE TABLE IF NOT EXISTS etl_id_map (
  batch_id uuid NOT NULL REFERENCES etl_import_batches(id) ON DELETE RESTRICT,
  entity_type varchar(40) NOT NULL,
  legacy_key text NOT NULL,
  target_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (batch_id, entity_type, legacy_key),
  UNIQUE (batch_id, entity_type, target_id)
);
CREATE OR REPLACE FUNCTION etl_id_map_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ETL ID map is append-only' USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS etl_id_map_no_change ON etl_id_map;
CREATE TRIGGER etl_id_map_no_change BEFORE UPDATE OR DELETE ON etl_id_map
FOR EACH ROW EXECUTE FUNCTION etl_id_map_append_only();
