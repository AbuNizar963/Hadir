CREATE TABLE IF NOT EXISTS settings_audit_log (
  id TEXT PRIMARY KEY,
  setting_key TEXT NOT NULL,
  previous_value TEXT,
  new_value TEXT,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  reason TEXT NOT NULL,
  redacted INTEGER NOT NULL DEFAULT 0 CHECK (redacted IN (0, 1)),
  changed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_settings_audit_key_changed
  ON settings_audit_log(setting_key, changed_at DESC, id DESC);

CREATE TRIGGER IF NOT EXISTS settings_audit_log_immutable_update
BEFORE UPDATE ON settings_audit_log
BEGIN
  SELECT RAISE(ABORT, 'settings audit log is append-only');
END;

CREATE TRIGGER IF NOT EXISTS settings_audit_log_immutable_delete
BEFORE DELETE ON settings_audit_log
BEGIN
  SELECT RAISE(ABORT, 'settings audit log is append-only');
END;
