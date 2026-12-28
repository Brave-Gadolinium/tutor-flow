-- T07: изменение начисления — отдельная явная проводка с причиной и автором.
-- Исходные платежи и корректировки не переписываются; начисление можно только
-- увеличить или уменьшить не ниже уже учтённых оплат (авансы/возвраты запрещены).
CREATE TABLE IF NOT EXISTS finance_charge_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  charge_id uuid NOT NULL REFERENCES finance_charges(id) ON DELETE RESTRICT,
  delta_kopecks bigint NOT NULL CHECK (delta_kopecks <> 0),
  previous_amount_kopecks bigint NOT NULL CHECK (previous_amount_kopecks >= 0),
  new_amount_kopecks bigint NOT NULL CHECK (new_amount_kopecks >= 0),
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_finance_charge_adjustments_charge ON finance_charge_adjustments (charge_id, created_at);
DROP TRIGGER IF EXISTS finance_charge_adjustments_append_only ON finance_charge_adjustments;
CREATE TRIGGER finance_charge_adjustments_append_only BEFORE UPDATE OR DELETE ON finance_charge_adjustments FOR EACH ROW EXECUTE FUNCTION finance_append_only();

-- Начисления не удаляются каскадом/вручную; их сумма меняется только через проводку выше.
CREATE OR REPLACE FUNCTION finance_charge_delete_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Начисления не удаляются: используйте корректировку начисления с причиной';
END $$;
DROP TRIGGER IF EXISTS finance_charges_no_delete ON finance_charges;
CREATE TRIGGER finance_charges_no_delete BEFORE DELETE ON finance_charges FOR EACH ROW EXECUTE FUNCTION finance_charge_delete_guard();
