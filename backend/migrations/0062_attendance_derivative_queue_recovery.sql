-- Accelerate stale RUNNING-claim discovery without changing queue data.
CREATE INDEX IF NOT EXISTS idx_attendance_derivative_queue_running_lease
  ON attendance_derivative_rebuild_queue(status, claimed_at, created_at);
