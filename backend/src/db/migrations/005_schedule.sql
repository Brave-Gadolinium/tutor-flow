-- T06: серверное расписание. PostgreSQL — единственный источник истины.
-- Старая таблица lessons сохраняется как архив T15.1 и больше не является рабочим расписанием.

CREATE TABLE IF NOT EXISTS lesson_series (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time time NOT NULL,
  start_date date NOT NULL,
  end_date date,
  timezone text NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 5 AND 720),
  notes text NOT NULL DEFAULT '',
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS lesson_series_teacher_idx ON lesson_series(teacher_id);

CREATE TABLE IF NOT EXISTS schedule_occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  series_id uuid REFERENCES lesson_series(id) ON DELETE CASCADE,
  occurrence_key date,
  title text NOT NULL,
  starts_at timestamptz NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 5 AND 720),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  notes text NOT NULL DEFAULT '',
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((series_id IS NULL) = (occurrence_key IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS schedule_occurrences_series_key_uidx
  ON schedule_occurrences(series_id, occurrence_key) WHERE series_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS schedule_occurrences_teacher_start_idx
  ON schedule_occurrences(teacher_id, starts_at);
CREATE INDEX IF NOT EXISTS schedule_occurrences_series_idx
  ON schedule_occurrences(series_id);

CREATE TABLE IF NOT EXISTS schedule_occurrence_participants (
  occurrence_id uuid NOT NULL REFERENCES schedule_occurrences(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
  hourly_rate_snapshot numeric(14, 2) NOT NULL CHECK (hourly_rate_snapshot >= 0),
  final_price numeric(14, 2) NOT NULL CHECK (final_price >= 0),
  is_paid boolean NOT NULL DEFAULT false,
  paid_at timestamptz,
  payment_id uuid,
  PRIMARY KEY (occurrence_id, student_id)
);
CREATE INDEX IF NOT EXISTS schedule_participants_student_idx
  ON schedule_occurrence_participants(student_id);

CREATE TABLE IF NOT EXISTS lesson_series_participants (
  series_id uuid NOT NULL REFERENCES lesson_series(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
  PRIMARY KEY (series_id, student_id)
);
CREATE INDEX IF NOT EXISTS lesson_series_participants_student_idx
  ON lesson_series_participants(student_id);

CREATE TABLE IF NOT EXISTS schedule_idempotency (
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key text NOT NULL,
  operation text NOT NULL,
  request_hash text NOT NULL,
  response_status integer NOT NULL,
  response_body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (teacher_id, key)
);

-- Совместимость T15.1: плоские уроки становятся разовыми занятиями с одним участником.
-- INSERT ... ON CONFLICT по (id) делает миграцию повторяемой; старые строки lessons не удаляются.
INSERT INTO schedule_occurrences (id, teacher_id, title, starts_at, duration_minutes, status, created_at, updated_at)
SELECT id, teacher_id, title, starts_at, duration_minutes,
       CASE status WHEN 'planned' THEN 'scheduled' ELSE status END,
       created_at, updated_at
FROM lessons
ON CONFLICT (id) DO NOTHING;

INSERT INTO schedule_occurrence_participants (occurrence_id, student_id, hourly_rate_snapshot, final_price)
SELECT l.id, l.student_id,
       round(p.default_hourly_rate::numeric, 2),
       round((p.default_hourly_rate * l.duration_minutes / 60.0)::numeric, 2)
FROM lessons l JOIN student_profiles p ON p.id = l.student_id AND p.teacher_id = l.teacher_id
ON CONFLICT (occurrence_id, student_id) DO NOTHING;
