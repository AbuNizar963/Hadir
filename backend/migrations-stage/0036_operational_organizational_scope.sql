-- Extend the organizational scope to operational records while preserving legacy IDs.
-- This migration is idempotent at the deployment runner level.
ALTER TABLE attendance ADD COLUMN organization_id TEXT;
ALTER TABLE attendance ADD COLUMN branch_id TEXT;
ALTER TABLE attendance ADD COLUMN department_id TEXT;
ALTER TABLE daily_attendance_status ADD COLUMN organization_id TEXT;
ALTER TABLE daily_attendance_status ADD COLUMN branch_id TEXT;
ALTER TABLE daily_attendance_status ADD COLUMN department_id TEXT;
ALTER TABLE requests ADD COLUMN organization_id TEXT;
ALTER TABLE requests ADD COLUMN branch_id TEXT;
ALTER TABLE requests ADD COLUMN department_id TEXT;
ALTER TABLE audit ADD COLUMN organization_id TEXT;
ALTER TABLE audit ADD COLUMN branch_id TEXT;
ALTER TABLE audit ADD COLUMN department_id TEXT;
ALTER TABLE escape_events ADD COLUMN organization_id TEXT;
ALTER TABLE escape_events ADD COLUMN branch_id TEXT;
ALTER TABLE escape_events ADD COLUMN department_id TEXT;

UPDATE attendance
SET organization_id=(SELECT organization_id FROM employees WHERE employees.id=attendance.employee_id),
    branch_id=(SELECT branch_id FROM employees WHERE employees.id=attendance.employee_id),
    department_id=(SELECT department_id FROM employees WHERE employees.id=attendance.employee_id)
WHERE organization_id IS NULL;
UPDATE daily_attendance_status
SET organization_id=(SELECT organization_id FROM employees WHERE employees.id=daily_attendance_status.employee_id),
    branch_id=(SELECT branch_id FROM employees WHERE employees.id=daily_attendance_status.employee_id),
    department_id=(SELECT department_id FROM employees WHERE employees.id=daily_attendance_status.employee_id)
WHERE organization_id IS NULL;
UPDATE requests
SET organization_id=(SELECT organization_id FROM employees WHERE employees.id=requests.employee_id),
    branch_id=(SELECT branch_id FROM employees WHERE employees.id=requests.employee_id),
    department_id=(SELECT department_id FROM employees WHERE employees.id=requests.employee_id)
WHERE organization_id IS NULL;
UPDATE audit
SET organization_id=(SELECT organization_id FROM employees WHERE employees.id=audit.employee_id),
    branch_id=(SELECT branch_id FROM employees WHERE employees.id=audit.employee_id),
    department_id=(SELECT department_id FROM employees WHERE employees.id=audit.employee_id)
WHERE organization_id IS NULL AND employee_id IS NOT NULL;
UPDATE escape_events
SET organization_id=(SELECT organization_id FROM employees WHERE employees.id=escape_events.employee_id),
    branch_id=(SELECT branch_id FROM employees WHERE employees.id=escape_events.employee_id),
    department_id=(SELECT department_id FROM employees WHERE employees.id=escape_events.employee_id)
WHERE organization_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_attendance_org_scope ON attendance(organization_id, branch_id, department_id, timestamp);
CREATE INDEX IF NOT EXISTS idx_daily_status_org_scope ON daily_attendance_status(organization_id, branch_id, department_id, attendance_day);
CREATE INDEX IF NOT EXISTS idx_requests_org_scope ON requests(organization_id, branch_id, department_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_org_scope ON audit(organization_id, branch_id, department_id, timestamp);
CREATE INDEX IF NOT EXISTS idx_escape_events_org_scope ON escape_events(organization_id, branch_id, department_id, timestamp);

CREATE TRIGGER IF NOT EXISTS trg_attendance_scope_insert AFTER INSERT ON attendance
WHEN NEW.employee_id IS NOT NULL
BEGIN
  UPDATE attendance SET organization_id=(SELECT organization_id FROM employees WHERE id=NEW.employee_id), branch_id=(SELECT branch_id FROM employees WHERE id=NEW.employee_id), department_id=(SELECT department_id FROM employees WHERE id=NEW.employee_id) WHERE id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS trg_attendance_scope_employee_update AFTER UPDATE OF employee_id ON attendance
WHEN NEW.employee_id IS NOT NULL
BEGIN
  UPDATE attendance SET organization_id=(SELECT organization_id FROM employees WHERE id=NEW.employee_id), branch_id=(SELECT branch_id FROM employees WHERE id=NEW.employee_id), department_id=(SELECT department_id FROM employees WHERE id=NEW.employee_id) WHERE id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS trg_daily_status_scope_insert AFTER INSERT ON daily_attendance_status
WHEN NEW.employee_id IS NOT NULL
BEGIN
  UPDATE daily_attendance_status SET organization_id=(SELECT organization_id FROM employees WHERE id=NEW.employee_id), branch_id=(SELECT branch_id FROM employees WHERE id=NEW.employee_id), department_id=(SELECT department_id FROM employees WHERE id=NEW.employee_id) WHERE attendance_day=NEW.attendance_day AND employee_id=NEW.employee_id;
END;
CREATE TRIGGER IF NOT EXISTS trg_requests_scope_insert AFTER INSERT ON requests
WHEN NEW.employee_id IS NOT NULL
BEGIN
  UPDATE requests SET organization_id=(SELECT organization_id FROM employees WHERE id=NEW.employee_id), branch_id=(SELECT branch_id FROM employees WHERE id=NEW.employee_id), department_id=(SELECT department_id FROM employees WHERE id=NEW.employee_id) WHERE id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS trg_requests_scope_employee_update AFTER UPDATE OF employee_id ON requests
WHEN NEW.employee_id IS NOT NULL
BEGIN
  UPDATE requests SET organization_id=(SELECT organization_id FROM employees WHERE id=NEW.employee_id), branch_id=(SELECT branch_id FROM employees WHERE id=NEW.employee_id), department_id=(SELECT department_id FROM employees WHERE id=NEW.employee_id) WHERE id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS trg_audit_scope_insert AFTER INSERT ON audit
WHEN NEW.employee_id IS NOT NULL
BEGIN
  UPDATE audit SET organization_id=(SELECT organization_id FROM employees WHERE id=NEW.employee_id), branch_id=(SELECT branch_id FROM employees WHERE id=NEW.employee_id), department_id=(SELECT department_id FROM employees WHERE id=NEW.employee_id) WHERE id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS trg_escape_scope_insert AFTER INSERT ON escape_events
WHEN NEW.employee_id IS NOT NULL
BEGIN
  UPDATE escape_events SET organization_id=(SELECT organization_id FROM employees WHERE id=NEW.employee_id), branch_id=(SELECT branch_id FROM employees WHERE id=NEW.employee_id), department_id=(SELECT department_id FROM employees WHERE id=NEW.employee_id) WHERE id=NEW.id;
END;
