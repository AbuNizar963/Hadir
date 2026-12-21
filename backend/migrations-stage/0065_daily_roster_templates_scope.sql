-- Tenant-scoped daily roster templates. Legacy owner templates remain untouched.
-- Empty scope keys represent an explicitly unassigned branch/department.
CREATE TABLE IF NOT EXISTS daily_roster_templates_scoped (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  branch_scope_id TEXT NOT NULL DEFAULT '',
  department_scope_id TEXT NOT NULL DEFAULT '',
  specialty TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  UNIQUE (organization_id, branch_scope_id, department_scope_id, specialty)
);
CREATE INDEX IF NOT EXISTS idx_daily_roster_templates_scoped_lookup
  ON daily_roster_templates_scoped(organization_id, branch_scope_id, department_scope_id, specialty);
