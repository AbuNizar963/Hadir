-- Enforce one outstanding device-change request per employee and
-- rate-limit PIN verification on the public device-rebind endpoint.
CREATE UNIQUE INDEX IF NOT EXISTS idx_device_rebind_one_pending_per_employee
  ON device_rebind_requests(employee_id)
  WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS device_rebind_rate_limits (
  subject_hash TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_device_rebind_rate_limits_lock
  ON device_rebind_rate_limits(locked_until);
