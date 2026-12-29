-- Финансовая запись всегда относится к существующей паре «занятие + участник».
-- Удаление участника с начислением запрещено на уровне БД; каскад не стирает финансы.
DO $$ BEGIN
  ALTER TABLE finance_charges ADD CONSTRAINT finance_charges_participant_fk
    FOREIGN KEY (occurrence_id, student_id) REFERENCES schedule_occurrence_participants (occurrence_id, student_id) ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
