-- T15.3: исторические события повышения уровня из локального снимка. Только чтение/архив, баланс не меняют.
CREATE TABLE IF NOT EXISTS learning_level_events (
  id uuid PRIMARY KEY,
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  from_level integer NOT NULL CHECK (from_level >= 1),
  to_level integer NOT NULL CHECK (to_level > from_level),
  xp_transaction_id uuid NOT NULL REFERENCES learning_reward_transactions(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS learning_level_events_student_idx ON learning_level_events(student_id, created_at);
CREATE OR REPLACE FUNCTION learning_level_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'learning_level_events is append-only' USING ERRCODE = '55000'; END $$;
DROP TRIGGER IF EXISTS learning_level_events_append_only_trg ON learning_level_events;
CREATE TRIGGER learning_level_events_append_only_trg BEFORE UPDATE OR DELETE ON learning_level_events FOR EACH ROW EXECUTE FUNCTION learning_level_events_append_only();
