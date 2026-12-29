-- T15.3: сохраняем игровые поля legacy-профиля. Монеты, XP и уровень не дублируются:
-- они выводятся из неизменяемого learning_reward_transactions (T12). Текущий узел — ссылка на узел курса.
ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS avatar_id text NOT NULL DEFAULT 'default';
ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS character_class text NOT NULL DEFAULT 'Исследователь';
ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS current_node_id uuid REFERENCES course_nodes(id) ON DELETE RESTRICT;
