-- Ensure the request ledger exists on clean production and stage databases.
CREATE TABLE IF NOT EXISTS device_rebind_requests (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  job_number TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  device_label TEXT,
  device_id TEXT,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT
);

-- Index pending requests for atomic duplicate checks and rate-limit PIN
-- verification on the public device-rebind endpoint.
CREATE INDEX IF NOT EXISTS idx_device_rebind_pending_employee
  ON device_rebind_requests(employee_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS device_rebind_rate_limits (
  subject_hash TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_device_rebind_rate_limits_lock
  ON device_rebind_rate_limits(locked_until);
