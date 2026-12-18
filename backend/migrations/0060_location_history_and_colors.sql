-- Preserve employee work-location assignments and historical report labels.
ALTER TABLE locations ADD COLUMN color TEXT;
ALTER TABLE attendance_reporting_facts ADD COLUMN location_name TEXT;
ALTER TABLE attendance_reporting_facts ADD COLUMN location_color TEXT;
WITH ranked_locations AS (
 SELECT id,ROW_NUMBER() OVER (ORDER BY name,id)-1 AS color_index FROM locations
)
UPDATE locations SET color=COALESCE(
 (SELECT CASE WHEN json_valid(s.value) THEN
    CASE
     WHEN length(json_extract(s.value,'$.'||json_quote(locations.id)))=7
      AND substr(json_extract(s.value,'$.'||json_quote(locations.id)),1,1)='#'
      AND substr(json_extract(s.value,'$.'||json_quote(locations.id)),2) NOT GLOB '*[^0-9a-fA-F]*'
     THEN lower(json_extract(s.value,'$.'||json_quote(locations.id))) ELSE NULL END
   ELSE NULL END
  FROM settings s WHERE s.key='locationColors' LIMIT 1),
 CASE (SELECT color_index%20 FROM ranked_locations WHERE id=locations.id)
  WHEN 0 THEN '#2563eb' WHEN 1 THEN '#dc2626' WHEN 2 THEN '#16a34a'
  WHEN 3 THEN '#ca8a04' WHEN 4 THEN '#111827' WHEN 5 THEN '#7c3aed'
  WHEN 6 THEN '#db2777' WHEN 7 THEN '#ea580c' WHEN 8 THEN '#0d9488'
  WHEN 9 THEN '#0891b2' WHEN 10 THEN '#4f46e5' WHEN 11 THEN '#65a30d'
  WHEN 12 THEN '#e11d48' WHEN 13 THEN '#d97706' WHEN 14 THEN '#475569'
  WHEN 15 THEN '#c026d3' WHEN 16 THEN '#059669' WHEN 17 THEN '#0284c7'
  WHEN 18 THEN '#6d28d9' ELSE '#92400e' END
) WHERE color IS NULL OR trim(color)='';

UPDATE attendance_reporting_facts
SET location_name=(SELECT name FROM locations WHERE id=attendance_reporting_facts.location_id),
    location_color=(SELECT color FROM locations WHERE id=attendance_reporting_facts.location_id)
WHERE location_id IS NOT NULL
 AND EXISTS(SELECT 1 FROM locations WHERE id=attendance_reporting_facts.location_id);

CREATE TABLE IF NOT EXISTS employee_location_history(
 id TEXT PRIMARY KEY DEFAULT(lower(hex(randomblob(16)))),
 employee_id TEXT NOT NULL, location_id TEXT NOT NULL, location_name TEXT,
 location_color TEXT, effective_from TEXT NOT NULL, effective_to TEXT
);
CREATE INDEX IF NOT EXISTS idx_employee_location_history_employee_period
 ON employee_location_history(employee_id,effective_from,effective_to);

-- Existing assignments are known from migration time onward only.
INSERT INTO employee_location_history(employee_id,location_id,location_name,location_color,effective_from,effective_to)
SELECT e.id,e.location_id,l.name,l.color,strftime('%Y-%m-%dT%H:%M:%fZ','now'),NULL
FROM employees e LEFT JOIN locations l ON l.id=e.location_id
WHERE e.location_id IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS trg_employee_location_history_insert
AFTER INSERT ON employees WHEN NEW.location_id IS NOT NULL
BEGIN
 INSERT INTO employee_location_history(employee_id,location_id,location_name,location_color,effective_from,effective_to)
 SELECT NEW.id,NEW.location_id,l.name,l.color,strftime('%Y-%m-%dT%H:%M:%fZ','now'),NULL
 FROM locations l WHERE l.id=NEW.location_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_employee_location_history_update
AFTER UPDATE OF location_id ON employees WHEN OLD.location_id IS NOT NEW.location_id
BEGIN
 UPDATE employee_location_history
 SET effective_to=strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE employee_id=OLD.id AND effective_to IS NULL;
 INSERT INTO employee_location_history(employee_id,location_id,location_name,location_color,effective_from,effective_to)
 SELECT NEW.id,NEW.location_id,l.name,l.color,strftime('%Y-%m-%dT%H:%M:%fZ','now'),NULL
 FROM locations l WHERE NEW.location_id IS NOT NULL AND l.id=NEW.location_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_location_refresh_historical_labels
AFTER UPDATE OF name,color ON locations
WHEN OLD.name IS NOT NEW.name OR OLD.color IS NOT NEW.color
BEGIN
 UPDATE employee_location_history SET location_name=NEW.name,location_color=NEW.color WHERE location_id=NEW.id;
 UPDATE attendance_reporting_facts SET location_name=NEW.name,location_color=NEW.color WHERE location_id=NEW.id;
END;

DROP TRIGGER IF EXISTS trg_locations_reassign_on_delete;
CREATE TRIGGER trg_locations_reassign_on_delete
BEFORE DELETE ON locations WHEN OLD.id<>'main'
BEGIN
 SELECT CASE
  WHEN NOT EXISTS(SELECT 1 FROM locations WHERE id='main')
  THEN RAISE(ABORT,'المقر الرئيسي غير موجود')
 END;
 UPDATE employees SET location_id='main' WHERE location_id=OLD.id;
END;
DROP TRIGGER IF EXISTS trg_locations_protect_main_delete;
CREATE TRIGGER trg_locations_protect_main_delete
BEFORE DELETE ON locations WHEN OLD.id='main'
BEGIN
 SELECT RAISE(ABORT,'لا يمكن حذف المقر الرئيسي');
END;

DELETE FROM settings WHERE key='locationColors';
