CREATE TABLE IF NOT EXISTS hr_leave_attachments (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES hr_leave_requests(id) ON DELETE CASCADE,
  employee_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  sha256 TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_hr_leave_attachments_request ON hr_leave_attachments(request_id, created_at);
CREATE INDEX IF NOT EXISTS idx_hr_leave_attachments_employee ON hr_leave_attachments(employee_id, created_at);
