-- Enterprise attendance engine (additive).
--
-- This migration is safe for local/emulator use and is never applied to
-- production without explicit owner approval. It does not modify or delete any
-- legacy attendance row: the legacy `attendance` table remains the write-through
-- ledger until the shadow-parity phase is signed off.

-- Append-only raw time events.
CREATE TABLE IF NOT EXISTS raw_time_events (
  event_id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('CHECK_IN','CHECK_OUT','BREAK_START','BREAK_END','ADJUSTMENT')),
  occurred_at TEXT NOT NULL,
  server_received_at TEXT NOT NULL,
  timezone TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('WEB','MOBILE','DEVICE','ADMIN','VIP','AUTO','IMPORT','CORRECTION')),
  provenance_json TEXT NOT NULL DEFAULT '{}',
  idempotency_key TEXT NOT NULL,
  schedule_assignment_id TEXT,
  policy_version TEXT NOT NULL,
  engine_version TEXT NOT NULL,
  sequence INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (employee_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_raw_time_events_employee_time
  ON raw_time_events(employee_id, occurred_at);

CREATE INDEX IF NOT EXISTS idx_raw_time_events_time
  ON raw_time_events(occurred_at);

-- Raw events cannot be updated or deleted in place. Corrections are appended.
CREATE TRIGGER IF NOT EXISTS raw_time_events_immutable_update
BEFORE UPDATE ON raw_time_events
BEGIN
  SELECT RAISE(ABORT, 'RAW_TIME_EVENTS_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS raw_time_events_immutable_delete
BEFORE DELETE ON raw_time_events
BEGIN
  SELECT RAISE(ABORT, 'RAW_TIME_EVENTS_IMMUTABLE');
END;

CREATE TABLE IF NOT EXISTS event_corrections (
  correction_id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('VOID','AMEND')),
  reason TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  replacement_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_event_corrections_event
  ON event_corrections(event_id, created_at);

-- Effective-dated schedule assignments.
CREATE TABLE IF NOT EXISTS schedule_assignments (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  schedule_json TEXT NOT NULL,
  policy_version TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  supersedes_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_schedule_assignments_employee
  ON schedule_assignments(employee_id, effective_from);

-- Overlap guard: one effective assignment per employee at any date.
CREATE TRIGGER IF NOT EXISTS schedule_assignments_no_overlap_insert
BEFORE INSERT ON schedule_assignments
BEGIN
  SELECT RAISE(ABORT, 'SCHEDULE_OVERLAP')
  WHERE EXISTS (
    SELECT 1 FROM schedule_assignments s
    WHERE s.employee_id = NEW.employee_id
      AND NEW.effective_from <= COALESCE(s.effective_to, '9999-12-31')
      AND s.effective_from <= COALESCE(NEW.effective_to, '9999-12-31')
  );
END;

CREATE TRIGGER IF NOT EXISTS schedule_assignments_no_overlap_update
BEFORE UPDATE ON schedule_assignments
BEGIN
  SELECT RAISE(ABORT, 'SCHEDULE_OVERLAP')
  WHERE EXISTS (
    SELECT 1 FROM schedule_assignments s
    WHERE s.id <> NEW.id
      AND s.employee_id = NEW.employee_id
      AND NEW.effective_from <= COALESCE(s.effective_to, '9999-12-31')
      AND s.effective_from <= COALESCE(NEW.effective_to, '9999-12-31')
  );
END;

-- Historical system time-zone changes. Existing instants are never rewritten.
CREATE TABLE IF NOT EXISTS timezone_history (
  id TEXT PRIMARY KEY,
  timezone TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  reason TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (effective_from)
);

CREATE INDEX IF NOT EXISTS idx_timezone_history_effective
  ON timezone_history(effective_from);

-- Versioned evaluations: rows are inserted, never overwritten.
CREATE TABLE IF NOT EXISTS attendance_evaluations (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  shift_id TEXT NOT NULL,
  attendance_day TEXT NOT NULL,
  version INTEGER NOT NULL,
  supersedes_id TEXT,
  reason TEXT NOT NULL,
  result_json TEXT NOT NULL,
  computed_at TEXT NOT NULL,
  as_of TEXT NOT NULL,
  engine_version TEXT NOT NULL,
  policy_version TEXT NOT NULL,
  timezone TEXT NOT NULL,
  inputs_hash TEXT NOT NULL,
  diff_json TEXT,
  UNIQUE (shift_id, version)
);

CREATE INDEX IF NOT EXISTS idx_attendance_evaluations_employee_day
  ON attendance_evaluations(employee_id, attendance_day);

CREATE INDEX IF NOT EXISTS idx_attendance_evaluations_shift
  ON attendance_evaluations(shift_id, version DESC);

CREATE TRIGGER IF NOT EXISTS attendance_evaluations_immutable_update
BEFORE UPDATE ON attendance_evaluations
BEGIN
  SELECT RAISE(ABORT, 'ATTENDANCE_EVALUATIONS_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS attendance_evaluations_immutable_delete
BEFORE DELETE ON attendance_evaluations
BEGIN
  SELECT RAISE(ABORT, 'ATTENDANCE_EVALUATIONS_IMMUTABLE');
END;

-- Employee lifecycle (hire, start, suspension, leave, termination, rehire,
-- department/location/job changes). Effective-dated, append-only.
CREATE TABLE IF NOT EXISTS employee_lifecycle_events (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('HIRE','START','SUSPEND','RESUME','LEAVE','RETURN','TRANSFER','TERMINATE','REHIRE')),
  effective_date TEXT NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}',
  reason TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_employee_lifecycle_employee
  ON employee_lifecycle_events(employee_id, effective_date);

CREATE TABLE IF NOT EXISTS enterprise_audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  subject TEXT NOT NULL,
  detail TEXT NOT NULL,
  timestamp TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_enterprise_audit_timestamp
  ON enterprise_audit_log(timestamp DESC);
