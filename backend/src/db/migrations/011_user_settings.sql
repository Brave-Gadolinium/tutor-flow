-- Личные настройки напоминаний и времени. Одна строка на пользователя;
-- доступ только через сессию владельца, это не общие настройки преподавателя.
CREATE TABLE IF NOT EXISTS user_settings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  reminder_minutes integer NOT NULL DEFAULT 10 CHECK (reminder_minutes BETWEEN 1 AND 60),
  reminder_mode text NOT NULL DEFAULT 'banner-and-browser' CHECK (reminder_mode IN ('banner-and-browser','banner','browser')),
  time_format text NOT NULL DEFAULT '24h' CHECK (time_format IN ('24h','12h')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
