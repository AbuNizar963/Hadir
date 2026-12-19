-- Support ordered recovery of abandoned RUNNING attendance-derivative claims.
CREATE INDEX IF NOT EXISTS idx_attendance_derivative_queue_running_lease
  ON attendance_derivative_rebuild_queue(status, created_at, claimed_at);
