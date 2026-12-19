-- Preserve delegation history while allowing repeated delegate/revoke cycles.
-- Only one active delegation may exist for a request approval sequence at a time.
PRAGMA foreign_keys = OFF;

CREATE TABLE hr_leave_approval_delegations_v2 (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  approval_sequence INTEGER NOT NULL,
  from_approver_id TEXT NOT NULL,
  to_approver_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired')),
  created_at TEXT NOT NULL
);

INSERT INTO hr_leave_approval_delegations_v2 (
  id, request_id, approval_sequence, from_approver_id, to_approver_id,
  reason, starts_at, ends_at, status, created_at
)
SELECT
  id, request_id, approval_sequence, from_approver_id, to_approver_id,
  reason, starts_at, ends_at, status, created_at
FROM hr_leave_approval_delegations;

DROP TABLE hr_leave_approval_delegations;
ALTER TABLE hr_leave_approval_delegations_v2 RENAME TO hr_leave_approval_delegations;

CREATE UNIQUE INDEX idx_hr_leave_delegations_one_active
  ON hr_leave_approval_delegations(request_id, approval_sequence)
  WHERE status='active';
CREATE INDEX idx_hr_leave_delegations_target
  ON hr_leave_approval_delegations(to_approver_id, status, ends_at);

PRAGMA foreign_keys = ON;
