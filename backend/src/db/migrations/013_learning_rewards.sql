-- T12: посещаемость, награды и достижения. Игровые валюты не связаны с рублями T07.
CREATE TABLE IF NOT EXISTS learning_attendance (
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  occurrence_id uuid NOT NULL,
  student_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('present','absent','late','excused')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (occurrence_id, student_id),
  CONSTRAINT learning_attendance_participant_fk
    FOREIGN KEY (occurrence_id, student_id)
    REFERENCES schedule_occurrence_participants(occurrence_id, student_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS learning_attendance_student_idx ON learning_attendance (student_id, occurrence_id);

CREATE TABLE IF NOT EXISTS learning_reward_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  source text NOT NULL CHECK (source IN ('lesson_attendance','homework','boss','achievement','manual_adjustment')),
  source_id text NOT NULL CHECK (char_length(source_id) > 0),
  reward_kind text NOT NULL CHECK (reward_kind IN ('coins','xp')),
  amount integer NOT NULL CHECK (amount BETWEEN -1000000000 AND 1000000000),
  tier text CHECK (tier IS NULL OR tier IN ('low','standard','high')),
  reason text NOT NULL CHECK (char_length(trim(reason)) > 0 AND char_length(reason) <= 500),
  reversal_of_id uuid REFERENCES learning_reward_transactions(id) ON DELETE RESTRICT,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  idempotency_key text,
  correction_kind text CHECK (correction_kind IS NULL OR correction_kind IN ('manual','reversal')),
  CONSTRAINT learning_reward_transactions_reversal_amount_chk CHECK ((reversal_of_id IS NULL) = (correction_kind IS DISTINCT FROM 'reversal')),
  CONSTRAINT learning_reward_transactions_reversal_negative_chk CHECK (reversal_of_id IS NULL OR amount < 0),
  CONSTRAINT learning_reward_transactions_active_nonnegative_chk CHECK (reversal_of_id IS NOT NULL OR correction_kind IS NOT NULL OR amount >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS reward_active_key_uidx ON learning_reward_transactions (student_id, idempotency_key);
CREATE UNIQUE INDEX IF NOT EXISTS reward_one_reversal_uidx ON learning_reward_transactions (reversal_of_id);
CREATE INDEX IF NOT EXISTS reward_student_created_idx ON learning_reward_transactions (student_id, created_at DESC, id DESC);

CREATE OR REPLACE FUNCTION reward_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'learning_reward_transactions is append-only' USING ERRCODE = '55000';
END $$;
DROP TRIGGER IF EXISTS learning_reward_transactions_append_only ON learning_reward_transactions;
CREATE TRIGGER learning_reward_transactions_append_only BEFORE UPDATE OR DELETE ON learning_reward_transactions
  FOR EACH ROW EXECUTE FUNCTION reward_append_only();

CREATE TABLE IF NOT EXISTS achievement_definitions (
  id text PRIMARY KEY,
  code text NOT NULL UNIQUE,
  title text NOT NULL,
  description text NOT NULL,
  icon_id text NOT NULL,
  criteria_version integer NOT NULL,
  reward_coins integer NOT NULL CHECK (reward_coins >= 0),
  reward_xp integer NOT NULL CHECK (reward_xp >= 0)
);
INSERT INTO achievement_definitions (id,code,title,description,icon_id,criteria_version,reward_coins,reward_xp) VALUES
 ('ach_first_lesson','first_lesson','Первый шаг','Посетить первый урок и получить награду за присутствие.','🎯',1,10,10),
 ('ach_five_lessons','five_lessons','Серия 3 дня','Заниматься три дня подряд — огонь серии не погаснет.','🔥',2,25,20),
 ('ach_first_homework','first_homework','Домашний герой','Получить награду за первое проверенное домашнее задание.','📚',1,10,10),
 ('ach_homework_streak_3','homework_streak_3','Три из трёх','Получить награду за три домашних задания подряд.','✍️',1,30,20),
 ('ach_first_boss','first_boss','Победитель босса','Пройти первую контрольную-босса.','🛡️',1,40,30),
 ('ach_boss_without_hints','boss_without_hints','Без подсказок','Победить босса с бонусом, не используя подсказки.','💎',1,50,40),
 ('ach_level_5','level_5','Пятый уровень','Достичь пятого уровня персонажа.','🏆',1,60,0)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS student_achievements (
  student_id uuid NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  achievement_id text NOT NULL REFERENCES achievement_definitions(id) ON DELETE RESTRICT,
  unlocked_at timestamptz NOT NULL DEFAULT now(),
  reward_transaction_id uuid REFERENCES learning_reward_transactions(id) ON DELETE RESTRICT,
  PRIMARY KEY (student_id, achievement_id)
);
CREATE OR REPLACE FUNCTION student_achievements_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'student_achievements cannot be deleted' USING ERRCODE = '55000'; END $$;
DROP TRIGGER IF EXISTS student_achievements_no_delete ON student_achievements;
CREATE TRIGGER student_achievements_no_delete BEFORE DELETE ON student_achievements FOR EACH ROW EXECUTE FUNCTION student_achievements_no_delete();
