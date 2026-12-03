-- Store precise approved permission periods separately from the legacy
-- date-range request table. This avoids rebuilding or altering old requests.
CREATE TABLE IF NOT EXISTS request_time_intervals (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  employee_id TEXT NOT NULL,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  timezone TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (julianday(end_at) > julianday(start_at))
);

CREATE INDEX IF NOT EXISTS idx_request_time_intervals_employee_period
  ON request_time_intervals(employee_id, start_at, end_at);
