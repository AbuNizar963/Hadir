-- Durable cleanup for employee profile-image objects that are no longer referenced.
CREATE TABLE IF NOT EXISTS profile_image_cleanup_queue (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','processing','dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at TEXT NOT NULL,
  lease_token TEXT,
  lease_until TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_profile_image_cleanup_ready
  ON profile_image_cleanup_queue(status, available_at, lease_until, created_at);

CREATE INDEX IF NOT EXISTS idx_employees_avatar_object_key
  ON employees(avatar) WHERE avatar IS NOT NULL;
