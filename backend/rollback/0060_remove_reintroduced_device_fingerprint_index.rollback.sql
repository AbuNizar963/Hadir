-- Manual rollback for 0060_remove_reintroduced_device_fingerprint_index.sql.
-- Recreates the exact legacy duplicate only when a verified rollback is required.
CREATE INDEX IF NOT EXISTS idx_employees_device_fingerprint
  ON employees(device_fingerprint);
