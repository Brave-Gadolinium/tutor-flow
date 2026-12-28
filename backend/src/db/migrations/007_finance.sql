-- T07: рубли учитываем только в копейках (BIGINT). Записи платежей неизменяемы;
-- исправление — отдельная корректирующая проводка с причиной.
ALTER TABLE schedule_occurrences ADD COLUMN IF NOT EXISTS finance_frozen boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS finance_charges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  occurrence_id uuid NOT NULL REFERENCES schedule_occurrences(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  amount_kopecks bigint NOT NULL CHECK (amount_kopecks >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (occurrence_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_finance_charges_teacher_student ON finance_charges (teacher_id, student_id);

CREATE TABLE IF NOT EXISTS finance_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  amount_kopecks bigint NOT NULL CHECK (amount_kopecks > 0),
  paid_at timestamptz NOT NULL,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_finance_payments_teacher_student ON finance_payments (teacher_id, student_id, paid_at DESC);

CREATE TABLE IF NOT EXISTS finance_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES finance_payments(id) ON DELETE RESTRICT,
  charge_id uuid NOT NULL REFERENCES finance_charges(id) ON DELETE RESTRICT,
  amount_kopecks bigint NOT NULL CHECK (amount_kopecks > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payment_id, charge_id)
);
CREATE INDEX IF NOT EXISTS idx_finance_allocations_charge ON finance_allocations (charge_id);

CREATE TABLE IF NOT EXISTS finance_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  payment_id uuid NOT NULL REFERENCES finance_payments(id) ON DELETE RESTRICT,
  charge_id uuid NOT NULL REFERENCES finance_charges(id) ON DELETE RESTRICT,
  amount_kopecks bigint NOT NULL CHECK (amount_kopecks < 0),
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_finance_corrections_charge ON finance_corrections (charge_id);

CREATE OR REPLACE FUNCTION finance_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Финансовые записи неизменяемы: используйте корректирующую проводку';
END $$;
DROP TRIGGER IF EXISTS finance_payments_append_only ON finance_payments;
CREATE TRIGGER finance_payments_append_only BEFORE UPDATE OR DELETE ON finance_payments FOR EACH ROW EXECUTE FUNCTION finance_append_only();
DROP TRIGGER IF EXISTS finance_allocations_append_only ON finance_allocations;
CREATE TRIGGER finance_allocations_append_only BEFORE UPDATE OR DELETE ON finance_allocations FOR EACH ROW EXECUTE FUNCTION finance_append_only();
DROP TRIGGER IF EXISTS finance_corrections_append_only ON finance_corrections;
CREATE TRIGGER finance_corrections_append_only BEFORE UPDATE OR DELETE ON finance_corrections FOR EACH ROW EXECUTE FUNCTION finance_append_only();

-- Переносим старые отметки T06/legacy ровно один раз: завершённые занятия получают начисления,
-- каждая отметка is_paid даёт одну неизменяемую оплату и распределение на всю сумму.
INSERT INTO finance_charges (teacher_id, occurrence_id, student_id, amount_kopecks)
SELECT o.teacher_id, o.id, p.student_id, round(p.final_price * 100)::bigint
FROM schedule_occurrence_participants p JOIN schedule_occurrences o ON o.id = p.occurrence_id
WHERE o.status = 'completed'
ON CONFLICT (occurrence_id, student_id) DO NOTHING;

INSERT INTO finance_charges (teacher_id, occurrence_id, student_id, amount_kopecks)
SELECT o.teacher_id, o.id, p.student_id, round(p.final_price * 100)::bigint
FROM schedule_occurrence_participants p JOIN schedule_occurrences o ON o.id = p.occurrence_id
WHERE p.is_paid = true
ON CONFLICT (occurrence_id, student_id) DO NOTHING;

WITH legacy AS (
  SELECT o.teacher_id, o.id AS occurrence_id, p.student_id, p.payment_id, p.paid_at, p.final_price,
         coalesce(p.payment_id, gen_random_uuid()) AS new_payment_id
  FROM schedule_occurrence_participants p JOIN schedule_occurrences o ON o.id = p.occurrence_id
  WHERE p.is_paid = true AND round(p.final_price * 100)::bigint > 0
), inserted_payment AS (
  INSERT INTO finance_payments (id, teacher_id, student_id, amount_kopecks, paid_at, note, created_at)
  SELECT new_payment_id, teacher_id, student_id, round(final_price * 100)::bigint, coalesce(paid_at, now()), 'Перенос отметки об оплате T06', coalesce(paid_at, now())
  FROM legacy ON CONFLICT (id) DO NOTHING RETURNING id, teacher_id, student_id, amount_kopecks, paid_at
)
INSERT INTO finance_allocations (payment_id, charge_id, amount_kopecks, created_at)
SELECT fp.id, c.id, fp.amount_kopecks, fp.paid_at
FROM inserted_payment fp
JOIN legacy l ON l.new_payment_id = fp.id
JOIN finance_charges c ON c.occurrence_id = l.occurrence_id AND c.student_id = l.student_id
ON CONFLICT (payment_id, charge_id) DO NOTHING;

ALTER TABLE schedule_occurrence_participants
  DROP COLUMN IF EXISTS is_paid,
  DROP COLUMN IF EXISTS paid_at,
  DROP COLUMN IF EXISTS payment_id;
