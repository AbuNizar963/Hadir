-- Keep the staged migration chain identical to production for schema parity.
DROP INDEX IF EXISTS idx_auth_sessions_active;
DROP INDEX IF EXISTS idx_auth_sessions_revoked;
DROP INDEX IF EXISTS idx_employees_device_fingerprint;
DROP INDEX IF EXISTS v1;
DROP INDEX IF EXISTS idx_attendance_timestamp;
PRAGMA optimize;
