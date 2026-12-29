-- T15.3: исторический каталог достижений из локального снимка. НЕ заменяет действующий achievement_definitions:
-- правила/награды сервера и legacy различаются, а открытия уже ссылаются на ID серверного каталога.
CREATE TABLE IF NOT EXISTS learning_legacy_achievements (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES etl_import_batches(id) ON DELETE RESTRICT,
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  legacy_key text NOT NULL,
  code text NOT NULL CHECK (char_length(trim(code)) > 0),
  title text NOT NULL CHECK (char_length(trim(title)) > 0),
  description text NOT NULL,
  icon_id text NOT NULL,
  criteria_version integer NOT NULL CHECK (criteria_version >= 1),
  reward_coins integer NOT NULL CHECK (reward_coins >= 0),
  reward_xp integer NOT NULL CHECK (reward_xp >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (batch_id, legacy_key),
  UNIQUE (batch_id, code)
);
CREATE OR REPLACE FUNCTION learning_legacy_achievements_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'learning_legacy_achievements is append-only' USING ERRCODE = '55000'; END $$;
DROP TRIGGER IF EXISTS learning_legacy_achievements_append_only_trg ON learning_legacy_achievements;
CREATE TRIGGER learning_legacy_achievements_append_only_trg BEFORE UPDATE OR DELETE ON learning_legacy_achievements FOR EACH ROW EXECUTE FUNCTION learning_legacy_achievements_append_only();
