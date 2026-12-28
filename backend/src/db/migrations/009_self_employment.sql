-- T07: отметка «внесено в Самозанятость» хранится у конкретного занятия.
-- Это только учётный признак, без отправки данных во внешние сервисы и без денежных списаний.
ALTER TABLE schedule_occurrences ADD COLUMN IF NOT EXISTS self_employment_registered boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_schedule_self_employment_pending ON schedule_occurrences (teacher_id, starts_at) WHERE status = 'completed' AND self_employment_registered = false;
