-- Preserve employee work-site assignments from this migration onward.
-- Older assignments cannot be reconstructed reliably; the baseline timestamp
-- intentionally marks the start of trustworthy assignment history.
CREATE TABLE IF NOT EXISTS employee_location_history (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  location_id TEXT,
  location_name TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  recorded_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'employee-assignment',
  CHECK (effective_to IS NULL OR effective_to >= effective_from)
);
CREATE INDEX IF NOT EXISTS idx_employee_location_history_employee_period
  ON employee_location_history(employee_id, effective_from, effective_to);
INSERT INTO employee_location_history (
  id, employee_id, location_id, location_name, effective_from, effective_to,
  recorded_at, source
)
SELECT lower(hex(randomblob(16))), e.id, e.location_id, l.name,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'baseline-at-installation'
FROM employees e LEFT JOIN locations l ON l.id = e.location_id
WHERE NOT EXISTS (
  SELECT 1 FROM employee_location_history h
  WHERE h.employee_id = e.id AND h.effective_to IS NULL
);
CREATE TRIGGER IF NOT EXISTS employee_location_history_insert
AFTER INSERT ON employees
BEGIN
  INSERT INTO employee_location_history (
    id, employee_id, location_id, location_name, effective_from,
    effective_to, recorded_at, source
  ) VALUES (
    lower(hex(randomblob(16))), NEW.id, NEW.location_id,
    (SELECT name FROM locations WHERE id = NEW.location_id LIMIT 1),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL,
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'employee-assignment'
  );
END;
CREATE TRIGGER IF NOT EXISTS employee_location_history_before_update
BEFORE UPDATE OF location_id ON employees
WHEN OLD.location_id IS NOT NEW.location_id
BEGIN
  UPDATE employee_location_history
  SET effective_to = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE employee_id = OLD.id AND effective_to IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS employee_location_history_after_update
AFTER UPDATE OF location_id ON employees
WHEN OLD.location_id IS NOT NEW.location_id
BEGIN
  INSERT INTO employee_location_history (
    id, employee_id, location_id, location_name, effective_from,
    effective_to, recorded_at, source
  ) VALUES (
    lower(hex(randomblob(16))), NEW.id, NEW.location_id,
    (SELECT name FROM locations WHERE id = NEW.location_id LIMIT 1),
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL,
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'employee-assignment'
  );
END;
CREATE TRIGGER IF NOT EXISTS employee_location_history_delete
AFTER DELETE ON employees
BEGIN
  UPDATE employee_location_history
  SET effective_to = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE employee_id = OLD.id AND effective_to IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS trg_locations_reassign_on_delete
BEFORE DELETE ON locations
WHEN OLD.id <> 'main'
BEGIN
  UPDATE employees SET location_id = 'main' WHERE location_id = OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS trg_locations_protect_main_delete
BEFORE DELETE ON locations
WHEN OLD.id = 'main'
BEGIN
  SELECT RAISE(ABORT, 'لا يمكن حذف المقر الرئيسي');
END;

CREATE TRIGGER IF NOT EXISTS employee_location_history_location_rename
AFTER UPDATE OF name ON locations
WHEN OLD.name IS NOT NEW.name
BEGIN
  UPDATE employee_location_history SET location_name = NEW.name WHERE location_id = NEW.id;
END;
