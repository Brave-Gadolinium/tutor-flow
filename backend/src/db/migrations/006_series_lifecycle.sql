-- T06: управляемая жизнь серии. История и отдельные изменения не удаляются физически.
ALTER TABLE lesson_series ADD COLUMN IF NOT EXISTS terminated_at timestamptz;
ALTER TABLE schedule_occurrences ADD COLUMN IF NOT EXISTS is_materialized boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS schedule_occurrences_series_idx ON schedule_occurrences(series_id, starts_at) WHERE series_id IS NOT NULL;
