-- F05: теория и мини-тест узла курса (Tutor Flow, этап 55).
-- Материал уникален для course_nodes. Вопросы/варианты — нормализованные строки,
-- попытка — неизменяемый снапшот контента, вопросов с правильными ответами и порога.
-- Правила целостности дублируют серверную валидацию (backend/src/theory/validation.ts).

-- 1. Новый источник наград в существующем ledger: теория-тест.
ALTER TABLE learning_reward_transactions DROP CONSTRAINT IF EXISTS learning_reward_transactions_source_check;
ALTER TABLE learning_reward_transactions ADD CONSTRAINT learning_reward_transactions_source_check
  CHECK (source IN ('lesson_attendance', 'homework', 'boss', 'achievement', 'manual_adjustment', 'theory_test'));

-- 2. Материал узла.
CREATE TABLE learning_theory_materials (
  id uuid PRIMARY KEY,
  course_node_id uuid NOT NULL UNIQUE REFERENCES course_nodes(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  blocks jsonb NOT NULL,
  sections jsonb NOT NULL,
  threshold_percent integer NOT NULL DEFAULT 70 CHECK (threshold_percent BETWEEN 1 AND 100),
  required_for_progression boolean NOT NULL DEFAULT true,
  is_published boolean NOT NULL DEFAULT true,
  reward_coins integer NOT NULL DEFAULT 10 CHECK (reward_coins BETWEEN 0 AND 1000000000),
  reward_xp integer NOT NULL DEFAULT 10 CHECK (reward_xp BETWEEN 0 AND 1000000000),
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION learning_theory_validate_material() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  b jsonb;
  s jsonb;
  bid text;
  sid text;
  t text;
  lang text;
  lim integer;
  seen_blocks text[] := '{}';
  seen_sections text[] := '{}';
  covered text[] := '{}';
BEGIN
  IF jsonb_typeof(NEW.blocks) <> 'array' OR jsonb_array_length(NEW.blocks) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'blocks must be an array of 1..100 items' USING ERRCODE = '23514';
  END IF;
  IF jsonb_typeof(NEW.sections) <> 'array' OR jsonb_array_length(NEW.sections) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'sections must be an array of 1..50 items' USING ERRCODE = '23514';
  END IF;
  IF char_length(NEW.title) > 200 THEN
    RAISE EXCEPTION 'material title is too long' USING ERRCODE = '23514';
  END IF;

  FOR b IN SELECT value FROM jsonb_array_elements(NEW.blocks) LOOP
    IF jsonb_typeof(b) <> 'object' THEN
      RAISE EXCEPTION 'block must be an object' USING ERRCODE = '23514';
    END IF;
    bid := b->>'id';
    IF bid IS NULL OR bid !~ '^[A-Za-z0-9_-]{1,64}$' THEN
      RAISE EXCEPTION 'block has invalid id' USING ERRCODE = '23514';
    END IF;
    IF array_position(seen_blocks, bid) IS NOT NULL THEN
      RAISE EXCEPTION 'duplicate block id: %', bid USING ERRCODE = '23514';
    END IF;
    seen_blocks := array_append(seen_blocks, bid);
    t := b->>'type';
    IF t IS NULL OR t NOT IN ('heading', 'text', 'callout', 'example', 'code') THEN
      RAISE EXCEPTION 'unknown block type' USING ERRCODE = '23514';
    END IF;
    IF t IN ('heading', 'text') THEN
      IF (b - 'id' - 'type' - 'text') <> '{}'::jsonb THEN
        RAISE EXCEPTION 'unexpected fields in % block', t USING ERRCODE = '23514';
      END IF;
      IF t = 'heading' THEN lim := 300; ELSE lim := 20000; END IF;
      IF jsonb_typeof(b->'text') IS DISTINCT FROM 'string' OR char_length(btrim(b->>'text')) = 0
         OR char_length(b->>'text') > lim THEN
        RAISE EXCEPTION '% block text length is invalid', t USING ERRCODE = '23514';
      END IF;
    ELSIF t IN ('callout', 'example') THEN
      IF (b - 'id' - 'type' - 'title' - 'text') <> '{}'::jsonb THEN
        RAISE EXCEPTION 'unexpected fields in % block', t USING ERRCODE = '23514';
      END IF;
      IF b ? 'title' AND (jsonb_typeof(b->'title') IS DISTINCT FROM 'string'
          OR char_length(btrim(b->>'title')) = 0 OR char_length(b->>'title') > 200) THEN
        RAISE EXCEPTION '% block title is invalid', t USING ERRCODE = '23514';
      END IF;
      IF t = 'callout' THEN lim := 5000; ELSE lim := 20000; END IF;
      IF jsonb_typeof(b->'text') IS DISTINCT FROM 'string' OR char_length(btrim(b->>'text')) = 0
         OR char_length(b->>'text') > lim THEN
        RAISE EXCEPTION '% block text length is invalid', t USING ERRCODE = '23514';
      END IF;
    ELSE
      IF (b - 'id' - 'type' - 'title' - 'language' - 'code') <> '{}'::jsonb THEN
        RAISE EXCEPTION 'unexpected fields in code block' USING ERRCODE = '23514';
      END IF;
      IF b ? 'title' AND (jsonb_typeof(b->'title') IS DISTINCT FROM 'string'
          OR char_length(btrim(b->>'title')) = 0 OR char_length(b->>'title') > 200) THEN
        RAISE EXCEPTION 'code block title is invalid' USING ERRCODE = '23514';
      END IF;
      lang := b->>'language';
      IF lang IS NULL OR lang !~ '^[A-Za-z0-9_+#.-]{1,40}$' THEN
        RAISE EXCEPTION 'code block language is invalid' USING ERRCODE = '23514';
      END IF;
      IF jsonb_typeof(b->'code') IS DISTINCT FROM 'string' OR char_length(btrim(b->>'code')) = 0
         OR char_length(b->>'code') > 20000 THEN
        RAISE EXCEPTION 'code block body length is invalid' USING ERRCODE = '23514';
      END IF;
    END IF;
  END LOOP;

  FOR s IN SELECT value FROM jsonb_array_elements(NEW.sections) LOOP
    IF jsonb_typeof(s) <> 'object' THEN
      RAISE EXCEPTION 'section must be an object' USING ERRCODE = '23514';
    END IF;
    IF (s - 'id' - 'title' - 'blockIds') <> '{}'::jsonb THEN
      RAISE EXCEPTION 'unexpected fields in section' USING ERRCODE = '23514';
    END IF;
    sid := s->>'id';
    IF sid IS NULL OR sid !~ '^[A-Za-z0-9_-]{1,64}$' THEN
      RAISE EXCEPTION 'section has invalid id' USING ERRCODE = '23514';
    END IF;
    IF array_position(seen_sections, sid) IS NOT NULL THEN
      RAISE EXCEPTION 'duplicate section id: %', sid USING ERRCODE = '23514';
    END IF;
    seen_sections := array_append(seen_sections, sid);
    IF jsonb_typeof(s->'title') IS DISTINCT FROM 'string' OR char_length(btrim(s->>'title')) = 0
       OR char_length(s->>'title') > 200 THEN
      RAISE EXCEPTION 'section title is invalid' USING ERRCODE = '23514';
    END IF;
    IF jsonb_typeof(s->'blockIds') IS DISTINCT FROM 'array' OR jsonb_array_length(s->'blockIds') < 1 THEN
      RAISE EXCEPTION 'section blockIds must be a non-empty array' USING ERRCODE = '23514';
    END IF;
    FOR bid IN SELECT jsonb_array_elements_text(s->'blockIds') LOOP
      IF array_position(seen_blocks, bid) IS NULL THEN
        RAISE EXCEPTION 'section references unknown block: %', bid USING ERRCODE = '23514';
      END IF;
      IF array_position(covered, bid) IS NOT NULL THEN
        RAISE EXCEPTION 'block belongs to more than one section: %', bid USING ERRCODE = '23514';
      END IF;
      covered := array_append(covered, bid);
    END LOOP;
  END LOOP;

  IF coalesce(array_length(covered, 1), 0) <> array_length(seen_blocks, 1) THEN
    RAISE EXCEPTION 'every block must belong to exactly one section' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER learning_theory_materials_validate
  BEFORE INSERT OR UPDATE OF blocks, sections, title ON learning_theory_materials
  FOR EACH ROW EXECUTE FUNCTION learning_theory_validate_material();

-- 3. Вопросы материала.
CREATE TABLE learning_theory_questions (
  id uuid PRIMARY KEY,
  material_id uuid NOT NULL REFERENCES learning_theory_materials(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 5),
  prompt text NOT NULL CHECK (char_length(btrim(prompt)) BETWEEN 1 AND 2000),
  explanation text NOT NULL DEFAULT '' CHECK (char_length(explanation) <= 5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (material_id, position)
);

-- 4. Варианты ответа.
CREATE TABLE learning_theory_options (
  id uuid PRIMARY KEY,
  question_id uuid NOT NULL REFERENCES learning_theory_questions(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position BETWEEN 1 AND 6),
  text text NOT NULL CHECK (char_length(btrim(text)) BETWEEN 1 AND 1000),
  is_correct boolean NOT NULL DEFAULT false,
  UNIQUE (question_id, position)
);
CREATE UNIQUE INDEX learning_theory_options_one_correct
  ON learning_theory_options(question_id) WHERE is_correct;

CREATE OR REPLACE FUNCTION learning_theory_check_questions_complete() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  mid uuid;
  n integer;
  mx integer;
BEGIN
  IF TG_OP = 'DELETE' THEN mid := OLD.material_id; ELSE mid := NEW.material_id; END IF;
  IF NOT EXISTS (SELECT 1 FROM learning_theory_materials WHERE id = mid) THEN
    RETURN NULL;
  END IF;
  SELECT count(*), max(position) INTO n, mx FROM learning_theory_questions WHERE material_id = mid;
  IF n < 1 OR n > 5 THEN
    RAISE EXCEPTION 'mini-test must contain 1..5 questions' USING ERRCODE = '23514';
  END IF;
  IF mx <> n THEN
    RAISE EXCEPTION 'question positions must be contiguous 1..n' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER learning_theory_questions_complete
  AFTER INSERT OR UPDATE OR DELETE ON learning_theory_questions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION learning_theory_check_questions_complete();

CREATE OR REPLACE FUNCTION learning_theory_check_options_valid() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  qid uuid;
  n integer;
  mx integer;
  correct_count integer;
BEGIN
  IF TG_OP = 'DELETE' THEN qid := OLD.question_id; ELSE qid := NEW.question_id; END IF;
  IF NOT EXISTS (SELECT 1 FROM learning_theory_questions WHERE id = qid) THEN
    RETURN NULL;
  END IF;
  SELECT count(*), max(position), count(*) FILTER (WHERE is_correct) INTO n, mx, correct_count
    FROM learning_theory_options WHERE question_id = qid;
  IF n < 2 OR n > 6 THEN
    RAISE EXCEPTION 'question must contain 2..6 options' USING ERRCODE = '23514';
  END IF;
  IF correct_count <> 1 THEN
    RAISE EXCEPTION 'question must contain exactly one correct option' USING ERRCODE = '23514';
  END IF;
  IF mx <> n THEN
    RAISE EXCEPTION 'option positions must be contiguous 1..n' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER learning_theory_options_valid
  AFTER INSERT OR UPDATE OR DELETE ON learning_theory_options
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION learning_theory_check_options_valid();

-- 5. Попытки: неизменяемый снапшот исходного материала.
CREATE TABLE learning_theory_attempts (
  id uuid PRIMARY KEY,
  material_id uuid NOT NULL REFERENCES learning_theory_materials(id) ON DELETE RESTRICT,
  course_node_id uuid NOT NULL REFERENCES course_nodes(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  attempt_number integer NOT NULL CHECK (attempt_number > 0),
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'passed', 'failed')),
  score integer NOT NULL DEFAULT 0 CHECK (score >= 0),
  question_count integer NOT NULL CHECK (question_count BETWEEN 1 AND 5),
  threshold_percent integer NOT NULL CHECK (threshold_percent BETWEEN 1 AND 100),
  pass_score integer NOT NULL,
  score_percent integer CHECK (score_percent IS NULL OR score_percent BETWEEN 0 AND 100),
  content_snapshot jsonb NOT NULL CHECK (jsonb_typeof(content_snapshot) = 'object'),
  questions_snapshot jsonb NOT NULL CHECK (jsonb_typeof(questions_snapshot) = 'array' AND jsonb_array_length(questions_snapshot) = question_count),
  reward_coins integer NOT NULL CHECK (reward_coins BETWEEN 0 AND 1000000000),
  reward_xp integer NOT NULL CHECK (reward_xp BETWEEN 0 AND 1000000000),
  reward_granted boolean NOT NULL DEFAULT false,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (student_id, material_id, attempt_number),
  CHECK (score <= question_count),
  CHECK (pass_score = CEIL(threshold_percent::numeric * question_count / 100)),
  CHECK (status = 'in_progress' OR completed_at IS NOT NULL),
  CHECK (NOT reward_granted OR status = 'passed')
);
CREATE UNIQUE INDEX learning_theory_attempts_one_active
  ON learning_theory_attempts(student_id, material_id) WHERE status = 'in_progress';
CREATE INDEX learning_theory_attempts_material_idx ON learning_theory_attempts(material_id, started_at DESC);
CREATE INDEX learning_theory_attempts_student_idx ON learning_theory_attempts(student_id, material_id);

CREATE OR REPLACE FUNCTION learning_theory_attempts_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'attempts cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF NEW.questions_snapshot IS DISTINCT FROM OLD.questions_snapshot
     OR NEW.content_snapshot IS DISTINCT FROM OLD.content_snapshot
     OR NEW.threshold_percent IS DISTINCT FROM OLD.threshold_percent
     OR NEW.pass_score IS DISTINCT FROM OLD.pass_score
     OR NEW.question_count IS DISTINCT FROM OLD.question_count
     OR NEW.reward_coins IS DISTINCT FROM OLD.reward_coins
     OR NEW.reward_xp IS DISTINCT FROM OLD.reward_xp
     OR NEW.student_id IS DISTINCT FROM OLD.student_id
     OR NEW.material_id IS DISTINCT FROM OLD.material_id
     OR NEW.course_node_id IS DISTINCT FROM OLD.course_node_id
     OR NEW.attempt_number IS DISTINCT FROM OLD.attempt_number
     OR NEW.started_at IS DISTINCT FROM OLD.started_at THEN
    RAISE EXCEPTION 'attempt snapshot fields are immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status <> 'in_progress' AND (
       NEW.status IS DISTINCT FROM OLD.status
       OR NEW.score IS DISTINCT FROM OLD.score
       OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
       OR NEW.score_percent IS DISTINCT FROM OLD.score_percent
       OR NEW.reward_granted IS DISTINCT FROM OLD.reward_granted) THEN
    RAISE EXCEPTION 'finished attempt is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'in_progress' AND NEW.status = 'in_progress' AND (
       NEW.completed_at IS DISTINCT FROM OLD.completed_at
       OR NEW.reward_granted IS DISTINCT FROM OLD.reward_granted) THEN
    RAISE EXCEPTION 'active attempt cannot carry a final result' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER learning_theory_attempts_immutable
  BEFORE UPDATE OR DELETE ON learning_theory_attempts
  FOR EACH ROW EXECUTE FUNCTION learning_theory_attempts_guard();

-- 6. Ответы: один на вопрос/попытку, append-only; правильный вариант берётся ТОЛЬКО из снапшота попытки.
CREATE TABLE learning_theory_answers (
  id uuid PRIMARY KEY,
  attempt_id uuid NOT NULL REFERENCES learning_theory_attempts(id) ON DELETE RESTRICT,
  question_id uuid NOT NULL,
  selected_option_id uuid NOT NULL,
  is_correct boolean NOT NULL,
  correct_option_id uuid NOT NULL,
  explanation text NOT NULL DEFAULT '',
  answered_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, question_id)
);
CREATE INDEX learning_theory_answers_attempt_idx ON learning_theory_answers(attempt_id);

CREATE OR REPLACE FUNCTION learning_theory_answer_before_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  a learning_theory_attempts%ROWTYPE;
  q jsonb;
  o jsonb;
  correct_id text;
  answered integer;
BEGIN
  SELECT * INTO a FROM learning_theory_attempts WHERE id = NEW.attempt_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'attempt not found' USING ERRCODE = '23503';
  END IF;
  IF a.status <> 'in_progress' THEN
    RAISE EXCEPTION 'attempt is already finished' USING ERRCODE = '23514';
  END IF;
  SELECT value INTO q FROM jsonb_array_elements(a.questions_snapshot) WHERE value->>'id' = NEW.question_id::text;
  IF q IS NULL THEN
    RAISE EXCEPTION 'question not found in attempt snapshot' USING ERRCODE = '23514';
  END IF;
  SELECT value INTO o FROM jsonb_array_elements(q->'options') WHERE value->>'id' = NEW.selected_option_id::text;
  IF o IS NULL THEN
    RAISE EXCEPTION 'option not found in attempt question' USING ERRCODE = '23514';
  END IF;
  correct_id := q->>'correctOptionId';
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(q->'options') WHERE value->>'id' = correct_id AND value->>'isCorrect' = 'true') THEN
    RAISE EXCEPTION 'attempt snapshot has no correct option for question' USING ERRCODE = '23514';
  END IF;
  SELECT count(*) INTO answered FROM learning_theory_answers WHERE attempt_id = NEW.attempt_id;
  IF answered >= a.question_count THEN
    RAISE EXCEPTION 'attempt already has answers for every question' USING ERRCODE = '23514';
  END IF;
  NEW.is_correct := (NEW.selected_option_id::text = correct_id);
  NEW.correct_option_id := correct_id::uuid;
  NEW.explanation := coalesce(q->>'explanation', '');
  RETURN NEW;
END $$;

CREATE TRIGGER learning_theory_answers_grade
  BEFORE INSERT ON learning_theory_answers
  FOR EACH ROW EXECUTE FUNCTION learning_theory_answer_before_insert();

CREATE OR REPLACE FUNCTION learning_theory_answers_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'answers are append-only' USING ERRCODE = '23514';
END $$;

CREATE TRIGGER learning_theory_answers_immutable
  BEFORE UPDATE OR DELETE ON learning_theory_answers
  FOR EACH ROW EXECUTE FUNCTION learning_theory_answers_append_only();

-- 7. Прогресс изучения теории (отдельно от теста и от завершения урока).
CREATE TABLE learning_theory_progress (
  student_id uuid NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  material_id uuid NOT NULL REFERENCES learning_theory_materials(id) ON DELETE CASCADE,
  section_id text NOT NULL CHECK (section_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  studied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (student_id, material_id, section_id)
);
