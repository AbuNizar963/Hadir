-- Configurable notification rules, idempotent event delivery and daily-roster approval workflow.
-- Additive only: existing attendance, roster assignments and issued documents are preserved.

CREATE TABLE IF NOT EXISTS notification_preferences (
  event_key TEXT PRIMARY KEY CHECK (event_key IN (
    'shift_reminder',
    'missing_checkout',
    'employee_absence',
    'attendance_anomaly',
    'correction_request',
    'request_decision',
    'roster_approval_late'
  )),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  recipients_json TEXT NOT NULL CHECK (json_valid(recipients_json)),
  lead_minutes INTEGER NOT NULL DEFAULT 30 CHECK (lead_minutes BETWEEN 0 AND 1440),
  grace_minutes INTEGER NOT NULL DEFAULT 15 CHECK (grace_minutes BETWEEN 0 AND 1440),
  deadline_time TEXT NOT NULL DEFAULT '18:00',
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_event_dedup (
  event_key TEXT NOT NULL,
  recipient_id TEXT NOT NULL,
  notification_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (event_key, recipient_id)
);

CREATE INDEX IF NOT EXISTS idx_notification_event_dedup_created
  ON notification_event_dedup(created_at DESC);

CREATE TABLE IF NOT EXISTS daily_roster_approval_state (
  roster_month TEXT PRIMARY KEY CHECK (length(roster_month) = 7 AND substr(roster_month, 5, 1) = '-' AND substr(roster_month, 1, 4) NOT GLOB '*[^0-9]*' AND substr(roster_month, 6, 2) BETWEEN '01' AND '12'),
  status TEXT NOT NULL CHECK (status IN ('draft', 'pending', 'approved', 'rejected')),
  specialties_json TEXT NOT NULL CHECK (json_valid(specialties_json)),
  snapshot_hash TEXT NOT NULL,
  deadline_at TEXT NOT NULL,
  submitted_at TEXT,
  submitted_by TEXT,
  approved_at TEXT,
  approved_by TEXT,
  rejected_at TEXT,
  rejected_by TEXT,
  rejection_reason TEXT,
  updated_at TEXT NOT NULL,
  CHECK (
    (status = 'draft' AND approved_at IS NULL AND approved_by IS NULL)
    OR status <> 'draft'
  ),
  CHECK (
    (status = 'approved' AND approved_at IS NOT NULL AND approved_by IS NOT NULL)
    OR status <> 'approved'
  )
);

CREATE TABLE IF NOT EXISTS daily_roster_approval_events (
  id TEXT PRIMARY KEY,
  roster_month TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('submitted', 'approved', 'rejected', 'reopened')),
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  snapshot_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_daily_roster_approval_events_month
  ON daily_roster_approval_events(roster_month, created_at DESC);

CREATE TRIGGER IF NOT EXISTS daily_roster_approval_events_immutable_update
BEFORE UPDATE ON daily_roster_approval_events
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'daily roster approval events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS daily_roster_approval_events_immutable_delete
BEFORE DELETE ON daily_roster_approval_events
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'daily roster approval events are append-only');
END;

INSERT INTO notification_preferences
  (event_key, enabled, recipients_json, lead_minutes, grace_minutes, deadline_time, updated_at, updated_by)
VALUES
  ('shift_reminder', 1, '["employee"]', 30, 0, '18:00', '2026-12-14T00:00:00.000Z', 'system'),
  ('missing_checkout', 1, '["employee","manager","supervisor"]', 0, 15, '18:00', '2026-12-14T00:00:00.000Z', 'system'),
  ('employee_absence', 1, '["manager","supervisor","owner"]', 0, 60, '18:00', '2026-12-14T00:00:00.000Z', 'system'),
  ('attendance_anomaly', 1, '["manager","supervisor","owner"]', 0, 0, '18:00', '2026-12-14T00:00:00.000Z', 'system'),
  ('correction_request', 1, '["manager","supervisor","owner"]', 0, 0, '18:00', '2026-12-14T00:00:00.000Z', 'system'),
  ('request_decision', 1, '["employee"]', 0, 0, '18:00', '2026-12-14T00:00:00.000Z', 'system'),
  ('roster_approval_late', 1, '["manager","owner"]', 0, 0, '18:00', '2026-12-14T00:00:00.000Z', 'system')
ON CONFLICT(event_key) DO NOTHING;
