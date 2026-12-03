-- Persist the reviewer and review timestamp on the legacy requests API table.
-- This table predates the employee_requests workflow table and is not rebuilt
-- by the compatibility migration when it already exists.
ALTER TABLE requests ADD COLUMN reviewed_at TEXT;
ALTER TABLE requests ADD COLUMN reviewed_by TEXT;

CREATE INDEX IF NOT EXISTS idx_requests_reviewed_by
  ON requests(reviewed_by, reviewed_at DESC)
  WHERE reviewed_by IS NOT NULL;
