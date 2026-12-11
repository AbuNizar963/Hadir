-- Daily official roster assignments and printable report templates.
-- Additive only: attendance and historical schedule tables remain untouched.
CREATE TABLE IF NOT EXISTS daily_roster_assignments (
  id TEXT PRIMARY KEY,
  roster_date TEXT NOT NULL,
  specialty TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  position TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(roster_date, specialty, employee_id)
);

CREATE INDEX IF NOT EXISTS idx_daily_roster_assignments_month_specialty
  ON daily_roster_assignments(roster_date, specialty, sort_order);
CREATE INDEX IF NOT EXISTS idx_daily_roster_assignments_employee_date
  ON daily_roster_assignments(employee_id, roster_date);

CREATE TABLE IF NOT EXISTS daily_roster_templates (
  id TEXT PRIMARY KEY,
  specialty TEXT NOT NULL UNIQUE,
  config_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
