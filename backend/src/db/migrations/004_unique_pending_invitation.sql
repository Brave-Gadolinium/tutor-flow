-- Один активный адрес может иметь только одно неиспользованное приглашение.
-- Устаревшие/отозванные приглашения остаются в журнале и не мешают новому.

WITH ranked AS (
  SELECT id,
         row_number() OVER (PARTITION BY lower(email) ORDER BY created_at DESC, id DESC) AS position
  FROM student_invitations
  WHERE accepted_at IS NULL AND revoked_at IS NULL
)
UPDATE student_invitations AS invitations
SET revoked_at = now()
FROM ranked
WHERE invitations.id = ranked.id AND ranked.position > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_student_invitations_one_active_email
  ON student_invitations (lower(email))
  WHERE accepted_at IS NULL AND revoked_at IS NULL;
