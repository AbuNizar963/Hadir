PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS hr_leave_approval_delegations (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  approval_sequence INTEGER NOT NULL,
  from_approver_id TEXT NOT NULL,
  to_approver_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired')),
  created_at TEXT NOT NULL,
  UNIQUE(request_id, approval_sequence, status)
);
CREATE INDEX IF NOT EXISTS idx_hr_leave_delegations_target ON hr_leave_approval_delegations(to_approver_id, status, ends_at);
CREATE TABLE IF NOT EXISTS hr_leave_approval_escalations (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  approval_sequence INTEGER NOT NULL,
  from_role TEXT NOT NULL,
  to_role TEXT NOT NULL,
  escalated_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hr_leave_escalations_request ON hr_leave_approval_escalations(request_id, approval_sequence, created_at);
