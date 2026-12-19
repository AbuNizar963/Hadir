PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Asia/Damascus',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS branches (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(organization_id, code)
);
CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  branch_id TEXT REFERENCES branches(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(organization_id, branch_id, code)
);
CREATE TABLE IF NOT EXISTS enterprise_policies (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  branch_id TEXT REFERENCES branches(id),
  department_id TEXT REFERENCES departments(id),
  version TEXT NOT NULL,
  policy_json TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  UNIQUE(organization_id, branch_id, department_id, version)
);

CREATE INDEX IF NOT EXISTS idx_branches_org ON branches(organization_id, active);
CREATE INDEX IF NOT EXISTS idx_departments_org_branch ON departments(organization_id, branch_id, active);
CREATE INDEX IF NOT EXISTS idx_enterprise_policies_scope ON enterprise_policies(organization_id, branch_id, department_id, active, effective_from);

-- Backfill legacy rows into one explicit organization and preserve existing IDs.
INSERT OR IGNORE INTO organizations(id,code,name,created_at,updated_at)
VALUES('org-default','default','المؤسسة الرئيسية',datetime('now'),datetime('now'));
UPDATE employees SET organization_id='org-default' WHERE organization_id IS NULL OR trim(organization_id)='';
UPDATE admin_accounts SET organization_id='org-default' WHERE organization_id IS NULL OR trim(organization_id)='';
INSERT OR IGNORE INTO organizations(id,code,name,created_at,updated_at)
SELECT DISTINCT organization_id, organization_id, 'مؤسسة ' || organization_id, datetime('now'), datetime('now')
FROM employees WHERE organization_id IS NOT NULL AND trim(organization_id)<>'';
INSERT OR IGNORE INTO organizations(id,code,name,created_at,updated_at)
SELECT DISTINCT organization_id, organization_id, 'مؤسسة ' || organization_id, datetime('now'), datetime('now')
FROM admin_accounts WHERE organization_id IS NOT NULL AND trim(organization_id)<>'';
INSERT OR IGNORE INTO branches(id,organization_id,code,name,created_at,updated_at)
SELECT branch_id, organization_id, branch_id, 'فرع ' || branch_id, datetime('now'), datetime('now')
FROM employees WHERE branch_id IS NOT NULL AND trim(branch_id)<>'';
INSERT OR IGNORE INTO departments(id,organization_id,branch_id,code,name,created_at,updated_at)
SELECT department_id, organization_id, branch_id, department_id, 'قسم ' || department_id, datetime('now'), datetime('now')
FROM employees WHERE department_id IS NOT NULL AND trim(department_id)<>'';
INSERT OR IGNORE INTO enterprise_policies(id,organization_id,version,policy_json,effective_from,created_by,created_at,updated_at)
SELECT 'policy-' || id, id, 'policy-default-1.0.0', '{"graceMinutes":10,"earlyLeaveGraceMinutes":0,"overtimeGraceMinutes":15,"absenceAfterMinutes":0,"maximumOvertimeMinutes":240}', date('now'), 'system', datetime('now'), datetime('now')
FROM organizations;

CREATE TRIGGER IF NOT EXISTS trg_employees_org_reference_insert
BEFORE INSERT ON employees WHEN NEW.organization_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM organizations WHERE id=NEW.organization_id)
BEGIN SELECT RAISE(ABORT, 'EMPLOYEE_ORGANIZATION_NOT_FOUND'); END;
CREATE TRIGGER IF NOT EXISTS trg_employees_org_reference_update
BEFORE UPDATE OF organization_id ON employees WHEN NEW.organization_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM organizations WHERE id=NEW.organization_id)
BEGIN SELECT RAISE(ABORT, 'EMPLOYEE_ORGANIZATION_NOT_FOUND'); END;
CREATE TRIGGER IF NOT EXISTS trg_admin_org_reference_update
BEFORE UPDATE OF organization_id ON admin_accounts WHEN NEW.organization_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM organizations WHERE id=NEW.organization_id)
BEGIN SELECT RAISE(ABORT, 'ADMIN_ORGANIZATION_NOT_FOUND'); END;
