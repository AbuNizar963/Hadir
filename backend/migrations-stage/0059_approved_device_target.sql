-- Keep the exact device approved by an administrator as a one-time reset authorization.
-- Manual administrator resets intentionally have no row and remain unrestricted.
CREATE TABLE IF NOT EXISTS device_rebind_authorizations (
  employee_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  approved_at TEXT NOT NULL,
  FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_device_rebind_authorizations_device
  ON device_rebind_authorizations(device_id);
