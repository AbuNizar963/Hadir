-- Remove only proven duplicate/redundant indexes.
-- Keep the canonical index names used by the current schema and query planner.
-- auth_sessions.token_hash is already UNIQUE, so the two composite indexes add no lookup value.
DROP INDEX IF EXISTS idx_auth_sessions_active;
DROP INDEX IF EXISTS idx_auth_sessions_revoked;

-- Exact duplicate device-fingerprint indexes; retain the singular canonical name.
DROP INDEX IF EXISTS idx_employees_device_fingerprint;

-- Exact duplicate violations employee/time index; retain idx_violations_employee.
DROP INDEX IF EXISTS v1;

-- The DESC index supports both ASC and DESC scans; retain idx_attendance_time.
DROP INDEX IF EXISTS idx_attendance_timestamp;

