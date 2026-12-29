-- T10: серверные курсы, узлы, назначение и прогресс. Без ledger наград.
CREATE TABLE IF NOT EXISTS courses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(trim(title)) > 0),
  description text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  reward_config jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS courses_teacher_idx ON courses(teacher_id, created_at);
CREATE TABLE IF NOT EXISTS course_nodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(trim(title)) > 0),
  description text NOT NULL DEFAULT '',
  kind text NOT NULL CHECK (kind IN ('lesson','practice','checkpoint','boss')),
  position integer NOT NULL CHECK (position > 0),
  prerequisite_node_ids uuid[] NOT NULL DEFAULT '{}',
  required_level integer NOT NULL DEFAULT 1 CHECK (required_level > 0),
  boss_config jsonb,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (course_id, position)
);
CREATE INDEX IF NOT EXISTS course_nodes_course_idx ON course_nodes(course_id, position);
CREATE TABLE IF NOT EXISTS course_assignments (
  student_id uuid PRIMARY KEY REFERENCES student_profiles(id) ON DELETE RESTRICT,
  teacher_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  course_id uuid NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS course_assignments_course_idx ON course_assignments(course_id);
CREATE TABLE IF NOT EXISTS course_node_progress (
  student_id uuid NOT NULL REFERENCES student_profiles(id) ON DELETE RESTRICT,
  node_id uuid NOT NULL REFERENCES course_nodes(id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('in_progress','completed')),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (student_id, node_id)
);
CREATE INDEX IF NOT EXISTS course_node_progress_node_idx ON course_node_progress(node_id);
