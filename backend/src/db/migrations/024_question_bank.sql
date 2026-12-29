-- Stage 57 / F05+: личный банк вопросов преподавателя.
-- Банк — независимое хранилище вопросов преподавателя. В материал (learning_theory_*) он попадает
-- ТОЛЬКО явным копированием на сервере (backend/src/theory/service.ts, PUT материала с {bankQuestionId}).
-- Связь материала с банком — информационная provenance-ссылка; содержимое материала от неё не зависит.

-- 1. Вопросы банка. Владелец — преподаватель (users.id); вопросы не привязаны к материалу/курсу.
CREATE TABLE question_bank_questions (
  id uuid PRIMARY KEY,
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position >= 1),
  prompt text NOT NULL CHECK (char_length(btrim(prompt)) BETWEEN 1 AND 2000),
  explanation text NOT NULL DEFAULT '' CHECK (char_length(explanation) <= 5000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (teacher_id, position)
);
CREATE INDEX question_bank_questions_teacher_idx ON question_bank_questions(teacher_id, position, created_at);

-- 2. Варианты ответа банка. Правила те же, что у вариантов материала (023):
--    2..6 вариантов, ровно один правильный, непрерывные позиции 1..n.
CREATE TABLE question_bank_options (
  id uuid PRIMARY KEY,
  question_id uuid NOT NULL REFERENCES question_bank_questions(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 6),
  text text NOT NULL CHECK (char_length(btrim(text)) BETWEEN 1 AND 1000),
  is_correct boolean NOT NULL DEFAULT false,
  UNIQUE (question_id, position)
);
CREATE UNIQUE INDEX question_bank_options_one_correct
  ON question_bank_options(question_id) WHERE is_correct;

CREATE OR REPLACE FUNCTION question_bank_check_options_valid() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  qid uuid;
  n integer;
  mx integer;
  correct_count integer;
BEGIN
  IF TG_OP = 'DELETE' THEN qid := OLD.question_id; ELSE qid := NEW.question_id; END IF;
  IF NOT EXISTS (SELECT 1 FROM question_bank_questions WHERE id = qid) THEN
    RETURN NULL;
  END IF;
  SELECT count(*), max(position), count(*) FILTER (WHERE is_correct) INTO n, mx, correct_count
    FROM question_bank_options WHERE question_id = qid;
  IF n < 2 OR n > 6 THEN
    RAISE EXCEPTION 'bank question must contain 2..6 options' USING ERRCODE = '23514';
  END IF;
  IF correct_count <> 1 THEN
    RAISE EXCEPTION 'bank question must contain exactly one correct option' USING ERRCODE = '23514';
  END IF;
  IF mx <> n THEN
    RAISE EXCEPTION 'bank option positions must be contiguous 1..n' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER question_bank_options_valid
  AFTER INSERT OR UPDATE OR DELETE ON question_bank_options
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION question_bank_check_options_valid();

-- Страховка от вопроса вовсе без вариантов: триггер на вариантах не сработает, если строк вариантов нет.
CREATE OR REPLACE FUNCTION question_bank_check_question_has_options() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM question_bank_options WHERE question_id = NEW.id;
  IF n < 2 OR n > 6 THEN
    RAISE EXCEPTION 'bank question must contain 2..6 options' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER question_bank_question_valid
  AFTER INSERT ON question_bank_questions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION question_bank_check_question_has_options();

-- 3. Provenance-ссылка у вопросов материала. Только информация о том, из какого вопроса банка
--    и какой его ревизии была сделана последняя копия. prompt/options/explanation материала
--    хранятся в его собственных строках и меняются только его собственным PUT.
--    При удалении вопроса банка (HTTP DELETE не предусмотрен) ссылка обнуляется, содержимое — нет.
--    Пара (id, revision) обнуляется одним BEFORE DELETE-триггером, чтобы CHECK на согласованность пары
--    никогда не наблюдал промежуточное состояние (id NULL, revision NOT NULL).
ALTER TABLE learning_theory_questions
  ADD COLUMN source_bank_question_id uuid,
  ADD COLUMN source_bank_revision integer,
  ADD CONSTRAINT learning_theory_questions_bank_source_fk
    FOREIGN KEY (source_bank_question_id) REFERENCES question_bank_questions(id)
    ON DELETE SET NULL (source_bank_question_id),
  ADD CONSTRAINT learning_theory_questions_bank_source_check
    CHECK ((source_bank_question_id IS NULL) = (source_bank_revision IS NULL)
           AND (source_bank_revision IS NULL OR source_bank_revision >= 1));

CREATE OR REPLACE FUNCTION question_bank_detach_from_materials() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE learning_theory_questions
     SET source_bank_question_id = NULL, source_bank_revision = NULL
   WHERE source_bank_question_id = OLD.id;
  RETURN OLD;
END $$;

CREATE TRIGGER question_bank_detach_before_delete
  BEFORE DELETE ON question_bank_questions
  FOR EACH ROW EXECUTE FUNCTION question_bank_detach_from_materials();
