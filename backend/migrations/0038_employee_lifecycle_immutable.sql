-- Employee lifecycle is a historical source of truth. Changes are appended
-- as new events; existing lifecycle records must never be rewritten or erased.
CREATE TRIGGER IF NOT EXISTS employee_lifecycle_immutable_update
BEFORE UPDATE ON employee_lifecycle_events
BEGIN
  SELECT RAISE(ABORT, 'EMPLOYEE_LIFECYCLE_IMMUTABLE');
END;

CREATE TRIGGER IF NOT EXISTS employee_lifecycle_immutable_delete
BEFORE DELETE ON employee_lifecycle_events
BEGIN
  SELECT RAISE(ABORT, 'EMPLOYEE_LIFECYCLE_IMMUTABLE');
END;

CREATE INDEX IF NOT EXISTS idx_employee_lifecycle_effective
ON employee_lifecycle_events(employee_id, effective_date DESC, created_at DESC, id DESC);
