CREATE INDEX IF NOT EXISTS idx_hr_leave_attachments_expiry
ON hr_leave_attachments(expires_at)
WHERE deleted_at IS NULL AND expires_at IS NOT NULL;
