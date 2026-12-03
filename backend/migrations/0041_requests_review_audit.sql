-- Keep legacy request rows compatible across databases whose historical
-- requests table has different column layouts. Review metadata lives in a
-- dedicated append-only table instead of ALTERing the legacy table.
CREATE TABLE IF NOT EXISTS request_review_audit (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  reviewer_id TEXT NOT NULL,
  reviewed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_request_review_audit_reviewer
  ON request_review_audit(reviewer_id, reviewed_at DESC);

CREATE TRIGGER IF NOT EXISTS request_review_audit_immutable_update
BEFORE UPDATE ON request_review_audit
BEGIN
  SELECT RAISE(ABORT, 'request review audit is append-only');
END;

CREATE TRIGGER IF NOT EXISTS request_review_audit_immutable_delete
BEFORE DELETE ON request_review_audit
BEGIN
  SELECT RAISE(ABORT, 'request review audit is append-only');
END;
