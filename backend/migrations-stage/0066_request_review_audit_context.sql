-- Store complete request status-transition context additively. The existing
-- request_review_audit table remains the immutable decision ledger; this
-- companion event table records creation, review and employee confirmation.
CREATE TABLE IF NOT EXISTS request_review_audit_context (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  previous_status TEXT,
  next_status TEXT NOT NULL CHECK (next_status IN ('pending','approved','rejected','confirmed')),
  reason TEXT NOT NULL DEFAULT '',
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_request_review_audit_context_request
  ON request_review_audit_context(request_id, created_at, id);

CREATE TRIGGER IF NOT EXISTS request_review_audit_context_immutable_update
BEFORE UPDATE ON request_review_audit_context
BEGIN
  SELECT RAISE(ABORT, 'request review audit context is append-only');
END;

CREATE TRIGGER IF NOT EXISTS request_review_audit_context_immutable_delete
BEFORE DELETE ON request_review_audit_context
BEGIN
  SELECT RAISE(ABORT, 'request review audit context is append-only');
END;
