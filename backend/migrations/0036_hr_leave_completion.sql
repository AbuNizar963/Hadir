-- Track normal leave completion without rebuilding the request table or changing its CHECK constraint.
ALTER TABLE hr_leave_requests ADD COLUMN completed_at TEXT;
CREATE INDEX IF NOT EXISTS idx_hr_leave_requests_completion
  ON hr_leave_requests(status, end_at, completed_at);
