-- Keep the newest outstanding request for each employee. Older duplicates
-- remain in history as superseded instead of being deleted.
WITH ranked_pending AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY employee_id
      ORDER BY created_at DESC, id DESC
    ) AS request_rank
  FROM device_rebind_requests
  WHERE status = 'pending'
)
UPDATE device_rebind_requests
SET
  status = 'superseded',
  resolved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  resolved_by = 'system-migration',
  reason = CASE
    WHEN COALESCE(reason, '') = '' THEN 'تم استبدال هذا الطلب بطلب أحدث أثناء ترقية النظام.'
    ELSE reason || ' — تم استبدال هذا الطلب بطلب أحدث أثناء ترقية النظام.'
  END
WHERE id IN (
  SELECT id
  FROM ranked_pending
  WHERE request_rank > 1
);

-- Enforce one outstanding device-change request per employee and
-- rate-limit PIN verification on the public device-rebind endpoint.
CREATE UNIQUE INDEX IF NOT EXISTS idx_device_rebind_one_pending_per_employee
  ON device_rebind_requests(employee_id)
  WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS device_rebind_rate_limits (
  subject_hash TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_device_rebind_rate_limits_lock
  ON device_rebind_rate_limits(locked_until);
