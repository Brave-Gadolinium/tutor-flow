-- T11: домашние задания, ревизии сдач и вложения. Содержимое файлов хранится вне PostgreSQL.
CREATE TABLE IF NOT EXISTS learning_homework_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  lesson_occurrence_id uuid REFERENCES schedule_occurrences(id) ON DELETE RESTRICT,
  course_node_id uuid REFERENCES course_nodes(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (char_length(trim(title)) > 0 AND char_length(title) <= 300),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 5000),
  due_at timestamptz,
  status text NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned','submitted','reviewed','returned')),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  reward_revision integer,
  reward_tier text CHECK (reward_tier IS NULL OR reward_tier IN ('low','standard','high')),
  coins_awarded integer NOT NULL DEFAULT 0 CHECK (coins_awarded >= 0),
  xp_awarded integer NOT NULL DEFAULT 0 CHECK (xp_awarded >= 0),
  teacher_comment text NOT NULL DEFAULT '' CHECK (char_length(teacher_comment) <= 5000),
  submitted_at timestamptz,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT learning_homework_assignments_reward_once_chk CHECK (reward_revision IS NULL OR reward_revision <= revision)
);
CREATE INDEX IF NOT EXISTS learning_homework_assignments_teacher_idx ON learning_homework_assignments(teacher_id, created_at DESC);
CREATE INDEX IF NOT EXISTS learning_homework_assignments_student_idx ON learning_homework_assignments(student_id, created_at DESC);

CREATE TABLE IF NOT EXISTS learning_homework_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES learning_homework_assignments(id) ON DELETE RESTRICT,
  revision integer NOT NULL CHECK (revision > 0),
  submission_text text NOT NULL DEFAULT '' CHECK (char_length(submission_text) <= 20000),
  submission_url text NOT NULL DEFAULT '' CHECK (char_length(submission_url) <= 2000),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  teacher_comment text NOT NULL DEFAULT '' CHECK (char_length(teacher_comment) <= 5000),
  reward_tier text CHECK (reward_tier IS NULL OR reward_tier IN ('low','standard','high')),
  coins_awarded integer NOT NULL DEFAULT 0 CHECK (coins_awarded >= 0),
  xp_awarded integer NOT NULL DEFAULT 0 CHECK (xp_awarded >= 0),
  UNIQUE (assignment_id, revision)
);
CREATE INDEX IF NOT EXISTS learning_homework_submissions_assignment_idx ON learning_homework_submissions(assignment_id, revision DESC);

CREATE TABLE IF NOT EXISTS learning_homework_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  assignment_id uuid NOT NULL REFERENCES learning_homework_assignments(id) ON DELETE RESTRICT,
  submission_id uuid NOT NULL REFERENCES learning_homework_submissions(id) ON DELETE RESTRICT,
  position integer NOT NULL DEFAULT 0 CHECK (position >= 0),
  name text NOT NULL CHECK (char_length(trim(name)) > 0 AND char_length(name) <= 255),
  mime_type text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  storage_key text NOT NULL UNIQUE,
  sha256 text NOT NULL CHECK (char_length(sha256) = 64),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS learning_homework_attachments_submission_idx ON learning_homework_attachments(submission_id);
CREATE INDEX IF NOT EXISTS learning_homework_attachments_assignment_idx ON learning_homework_attachments(assignment_id);

CREATE OR REPLACE FUNCTION homework_submission_identity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.assignment_id IS DISTINCT FROM OLD.assignment_id OR NEW.revision IS DISTINCT FROM OLD.revision
     OR NEW.submission_text IS DISTINCT FROM OLD.submission_text OR NEW.submission_url IS DISTINCT FROM OLD.submission_url
     OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN
    RAISE EXCEPTION 'homework submission content is immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS homework_submission_identity_guard ON learning_homework_submissions;
CREATE TRIGGER homework_submission_identity_guard BEFORE UPDATE ON learning_homework_submissions FOR EACH ROW EXECUTE FUNCTION homework_submission_identity_guard();
CREATE OR REPLACE FUNCTION homework_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'homework history cannot be deleted' USING ERRCODE = '55000'; END $$;
DROP TRIGGER IF EXISTS learning_homework_submissions_no_delete ON learning_homework_submissions;
CREATE TRIGGER learning_homework_submissions_no_delete BEFORE DELETE ON learning_homework_submissions FOR EACH ROW EXECUTE FUNCTION homework_no_delete();
DROP TRIGGER IF EXISTS learning_homework_attachments_no_delete ON learning_homework_attachments;
CREATE TRIGGER learning_homework_attachments_no_delete BEFORE DELETE ON learning_homework_attachments FOR EACH ROW EXECUTE FUNCTION homework_no_delete();
DROP TRIGGER IF EXISTS learning_homework_assignments_no_delete ON learning_homework_assignments;
CREATE TRIGGER learning_homework_assignments_no_delete BEFORE DELETE ON learning_homework_assignments FOR EACH ROW EXECUTE FUNCTION homework_no_delete();
