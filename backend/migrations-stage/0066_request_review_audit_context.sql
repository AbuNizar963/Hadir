-- Store complete request-review transition context additively. The existing
-- request_review_audit table remains the immutable decision ledger; this
-- companion table avoids altering legacy schemas or rewriting prior decisions.
CREATE TABLE IF NOT EXISTS request_review_audit_context (
  request_id TEXT PRIMARY KEY,
  previous_status TEXT,
  next_status TEXT NOT NULL CHECK (next_status IN ('approved','rejected')),
  reason TEXT NOT NULL DEFAULT '',
  reviewer_role TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_request_review_audit_context_created
  ON request_review_audit_context(created_at DESC, request_id);
