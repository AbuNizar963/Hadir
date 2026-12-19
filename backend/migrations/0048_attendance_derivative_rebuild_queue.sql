-- Durable, idempotent retry queue for attendance projections.
-- Additive only: legacy attendance and derived tables remain untouched.
CREATE TABLE IF NOT EXISTS attendance_derivative_rebuild_queue (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,
  event_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  attendance_day TEXT NOT NULL,
  reason TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT,
  actor_role TEXT,
  provenance_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL CHECK (status IN ('PENDING','RUNNING','SUCCEEDED','FAILED')) DEFAULT 'PENDING',
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at TEXT NOT NULL,
  claimed_at TEXT,
  completed_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attendance_derivative_queue_ready
  ON attendance_derivative_rebuild_queue(status, available_at, created_at);
CREATE INDEX IF NOT EXISTS idx_attendance_derivative_queue_employee_day
  ON attendance_derivative_rebuild_queue(employee_id, attendance_day);
CREATE INDEX IF NOT EXISTS idx_attendance_derivative_queue_event
  ON attendance_derivative_rebuild_queue(event_id);
