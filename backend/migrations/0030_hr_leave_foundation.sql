PRAGMA foreign_keys = ON;

-- HR leave foundation. This migration is additive and must be exercised on an
-- isolated D1 before any shared or production database rollout.
CREATE TABLE IF NOT EXISTS hr_leave_types (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  unit TEXT NOT NULL DEFAULT 'day' CHECK (unit IN ('day','hour')),
  paid INTEGER NOT NULL DEFAULT 1 CHECK (paid IN (0,1)),
  default_entitlement_minutes INTEGER NOT NULL DEFAULT 0 CHECK (default_entitlement_minutes >= 0),
  max_balance_minutes INTEGER CHECK (max_balance_minutes IS NULL OR max_balance_minutes >= 0),
  carryover_limit_minutes INTEGER CHECK (carryover_limit_minutes IS NULL OR carryover_limit_minutes >= 0),
  allow_negative INTEGER NOT NULL DEFAULT 0 CHECK (allow_negative IN (0,1)),
  min_request_minutes INTEGER NOT NULL DEFAULT 1 CHECK (min_request_minutes > 0),
  max_request_minutes INTEGER CHECK (max_request_minutes IS NULL OR max_request_minutes >= min_request_minutes),
  requires_attachment INTEGER NOT NULL DEFAULT 0 CHECK (requires_attachment IN (0,1)),
  scope_type TEXT NOT NULL DEFAULT 'organization' CHECK (scope_type IN ('organization','branch','department','employee')),
  scope_id TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (effective_to IS NULL OR effective_to >= effective_from)
);
CREATE INDEX IF NOT EXISTS idx_hr_leave_types_scope ON hr_leave_types(scope_type, scope_id, active, effective_from);

CREATE TABLE IF NOT EXISTS hr_leave_balances (
  employee_id TEXT NOT NULL,
  leave_type_id TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  opening_minutes INTEGER NOT NULL DEFAULT 0,
  accrued_minutes INTEGER NOT NULL DEFAULT 0,
  consumed_minutes INTEGER NOT NULL DEFAULT 0,
  restored_minutes INTEGER NOT NULL DEFAULT 0,
  closing_minutes INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (employee_id, leave_type_id, period_start),
  CHECK (period_end >= period_start)
);
CREATE INDEX IF NOT EXISTS idx_hr_leave_balances_employee ON hr_leave_balances(employee_id, period_end DESC);

CREATE TABLE IF NOT EXISTS hr_leave_ledger (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  leave_type_id TEXT NOT NULL,
  amount_minutes INTEGER NOT NULL CHECK (amount_minutes <> 0),
  balance_after_minutes INTEGER NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('accrual','consumption','restoration','expiry','adjustment')),
  source_id TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  reason TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hr_leave_ledger_employee ON hr_leave_ledger(employee_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_hr_leave_ledger_source ON hr_leave_ledger(source_id, event_type);

CREATE TRIGGER IF NOT EXISTS trg_hr_leave_ledger_no_update
BEFORE UPDATE ON hr_leave_ledger
BEGIN
  SELECT RAISE(ABORT, 'HR_LEAVE_LEDGER_APPEND_ONLY');
END;
CREATE TRIGGER IF NOT EXISTS trg_hr_leave_ledger_no_delete
BEFORE DELETE ON hr_leave_ledger
BEGIN
  SELECT RAISE(ABORT, 'HR_LEAVE_LEDGER_APPEND_ONLY');
END;

CREATE TABLE IF NOT EXISTS hr_leave_requests (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  leave_type_id TEXT NOT NULL,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  requested_minutes INTEGER NOT NULL CHECK (requested_minutes > 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled','partially_cancelled','extended','returned')),
  idempotency_key TEXT NOT NULL UNIQUE,
  version INTEGER NOT NULL DEFAULT 1,
  parent_request_id TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  approved_at TEXT,
  cancelled_at TEXT,
  actual_return_at TEXT,
  effective_end_at TEXT,
  CHECK (end_at >= start_at),
  CHECK (effective_end_at IS NULL OR effective_end_at >= start_at)
);
CREATE INDEX IF NOT EXISTS idx_hr_leave_requests_employee ON hr_leave_requests(employee_id, start_at DESC);
CREATE INDEX IF NOT EXISTS idx_hr_leave_requests_status ON hr_leave_requests(status, start_at);

CREATE TABLE IF NOT EXISTS hr_leave_request_events (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  reason TEXT,
  actor_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hr_leave_request_events_request ON hr_leave_request_events(request_id, created_at);

CREATE TABLE IF NOT EXISTS hr_leave_approvals (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  sequence INTEGER NOT NULL CHECK (sequence > 0),
  approver_role TEXT NOT NULL,
  approver_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','returned','delegated')),
  decision_reason TEXT,
  decided_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (request_id, sequence)
);
CREATE INDEX IF NOT EXISTS idx_hr_leave_approvals_actor ON hr_leave_approvals(approver_id, status);
CREATE INDEX IF NOT EXISTS idx_hr_leave_approvals_request ON hr_leave_approvals(request_id, sequence);
