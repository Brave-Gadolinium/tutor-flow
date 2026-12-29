-- Минимальный общий контур: ставка ученика, приглашения и повторная отправка уроков.
-- Локальные группы/серии/платежи/курсы переносятся отдельными задачами T16+.

ALTER TABLE student_profiles
  ADD COLUMN IF NOT EXISTS default_hourly_rate double precision NOT NULL DEFAULT 1500
    CHECK (default_hourly_rate >= 0);

CREATE TABLE IF NOT EXISTS student_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
  email text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS student_invitations_student_idx
  ON student_invitations (student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS student_invitations_teacher_idx
  ON student_invitations (teacher_id);

ALTER TABLE lessons
  ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX IF NOT EXISTS lessons_teacher_idempotency_uidx
  ON lessons (teacher_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
