ALTER TABLE attendance ADD COLUMN challenge_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_challenge_id
  ON attendance(challenge_id)
  WHERE challenge_id IS NOT NULL;
