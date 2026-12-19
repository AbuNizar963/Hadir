-- Repair the historical device-fingerprint index duplication.
-- 0004_z_device_security.sql may be applied as a renamed ledger entry after
-- 0051_remove_redundant_indexes.sql has already run on an existing database.
-- Keep the canonical singular index created by 0005_harden_device_rebind.sql.
DROP INDEX IF EXISTS idx_employees_device_fingerprint;
CREATE INDEX IF NOT EXISTS idx_employee_device_fingerprint
  ON employees(device_fingerprint);
