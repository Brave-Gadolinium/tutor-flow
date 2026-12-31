CREATE TABLE IF NOT EXISTS student_wallets (
  student_id uuid PRIMARY KEY REFERENCES student_profiles(id) ON DELETE CASCADE,
  balance integer NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO student_wallets (student_id, balance)
SELECT id, 0 FROM student_profiles
ON CONFLICT (student_id) DO NOTHING;
