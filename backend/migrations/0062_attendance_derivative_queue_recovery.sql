-- Recover abandoned attendance-derivative claims and bound repeated failures.
ALTER TABLE attendance_derivative_rebuild_queue
  ADD COLUMN dead_lettered_at TEXT;

CREATE INDEX IF NOT EXISTS idx_attendance_derivative_queue_running_lease
  ON attendance_derivative_rebuild_queue(claimed_at, created_at)
  WHERE status='RUNNING' AND dead_lettered_at IS NULL;
