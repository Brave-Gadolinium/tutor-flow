-- F04/C03: явная учебная связь занятия с узлом собственного курса преподавателя.
ALTER TABLE schedule_occurrences ADD COLUMN IF NOT EXISTS course_node_id uuid REFERENCES course_nodes(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS schedule_occurrences_course_node_idx ON schedule_occurrences(course_node_id) WHERE course_node_id IS NOT NULL;
