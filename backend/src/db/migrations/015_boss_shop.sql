-- T13: попытки босса, каталог косметики, инвентарь и экипировка. Только игровые монеты/XP.
CREATE TABLE IF NOT EXISTS boss_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  node_id uuid NOT NULL REFERENCES course_nodes(id) ON DELETE RESTRICT,
  result text NOT NULL CHECK (result IN ('failed','passed','passed_with_bonus')),
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS boss_attempts_student_node_idx ON boss_attempts (student_id, node_id, created_at DESC);
CREATE OR REPLACE FUNCTION boss_attempts_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'boss_attempts is append-only' USING ERRCODE = '55000'; END $$;
DROP TRIGGER IF EXISTS boss_attempts_append_only_trg ON boss_attempts;
CREATE TRIGGER boss_attempts_append_only_trg BEFORE UPDATE OR DELETE ON boss_attempts FOR EACH ROW EXECUTE FUNCTION boss_attempts_append_only();

CREATE TABLE IF NOT EXISTS character_items (
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  item_key text NOT NULL CHECK (item_key ~ '^[a-z][a-z0-9_]{1,60}$'),
  code text NOT NULL,
  title text NOT NULL CHECK (char_length(trim(title)) > 0),
  description text NOT NULL DEFAULT '',
  slot text NOT NULL CHECK (slot IN ('avatar','frame','background','badge','accessory')),
  price_coins integer NOT NULL CHECK (price_coins BETWEEN 0 AND 1000000),
  is_active boolean NOT NULL DEFAULT true,
  icon text NOT NULL DEFAULT '✨',
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (teacher_id, item_key),
  UNIQUE (teacher_id, code)
);
CREATE TABLE IF NOT EXISTS student_inventory (
  student_id uuid NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  item_key text NOT NULL,
  purchased_at timestamptz NOT NULL DEFAULT now(),
  equipped boolean NOT NULL DEFAULT false,
  price_paid_coins integer NOT NULL CHECK (price_paid_coins >= 0),
  PRIMARY KEY (student_id, item_key),
  FOREIGN KEY (teacher_id, item_key) REFERENCES character_items(teacher_id, item_key) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS student_inventory_teacher_idx ON student_inventory (teacher_id, student_id);
