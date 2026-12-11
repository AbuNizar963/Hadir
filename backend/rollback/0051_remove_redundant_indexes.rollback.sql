-- Manual rollback for backend/migrations/0051_remove_redundant_indexes.sql.
-- Run only after verifying the production backup and confirming rollback is required.
CREATE INDEX IF NOT EXISTS idx_auth_sessions_active ON auth_sessions(token_hash, revoked_at);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_revoked ON auth_sessions(token_hash, revoked_at);
CREATE INDEX IF NOT EXISTS idx_employees_device_fingerprint ON employees(device_fingerprint);
CREATE INDEX IF NOT EXISTS v1 ON violations(employee_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_timestamp ON attendance(timestamp);
PRAGMA optimize;
