-- Persist the exact replacement device approved by an administrator.
-- Manual administrator resets have no authorization row and remain unrestricted.
CREATE TABLE IF NOT EXISTS employee_device_rebind_authorizations (
  employee_id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  approved_at TEXT NOT NULL,
  approved_by TEXT NOT NULL
);
