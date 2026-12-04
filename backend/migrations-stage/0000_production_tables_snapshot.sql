-- Reconstructed from live production sqlite_master on 2026-12-03. Schema only; isolated validation only.

CREATE TABLE _cf_KV (
        key TEXT PRIMARY KEY,
        value BLOB
      ) WITHOUT ROWID;

CREATE TABLE admin_accounts (   id TEXT PRIMARY KEY,   username TEXT NOT NULL UNIQUE,   password_hash TEXT NOT NULL,   name TEXT NOT NULL,   role TEXT NOT NULL CHECK (role IN ('owner','manager','supervisor')),   active INTEGER NOT NULL DEFAULT 1,   created_at TEXT NOT NULL , organization_id TEXT, branch_id TEXT, department_id TEXT);

CREATE TABLE ai_insights (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  scope_id TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  evidence TEXT,
  confidence REAL,
  created_at TEXT NOT NULL,
  expires_at TEXT
);

CREATE TABLE anomaly_events (
  id TEXT PRIMARY KEY,
  employee_id TEXT,
  type TEXT NOT NULL,
  score REAL NOT NULL DEFAULT 0,
  evidence TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  detected_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE TABLE attendance(id TEXT PRIMARY KEY,employee_id TEXT NOT NULL,job_number TEXT NOT NULL,employee_name TEXT NOT NULL,type TEXT NOT NULL,timestamp TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,distance_meters REAL NOT NULL,device_id TEXT NOT NULL,ip TEXT NOT NULL,qr_code TEXT NOT NULL,location_id TEXT);

CREATE TABLE attendance_challenges (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  type TEXT NOT NULL,
  qr_code TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  location_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE attendance_exceptions (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  attendance_day TEXT NOT NULL,
  shift_start TEXT NOT NULL,
  shift_end TEXT NOT NULL,
  schedule_type TEXT NOT NULL,
  exception_code TEXT NOT NULL CHECK (exception_code IN ('MISSING_CLOCK_IN','MISSING_CLOCK_OUT','NO_SHOW')),
  state TEXT NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN','PENDING_REGULARIZATION','APPROVED','REJECTED','CANCELLED')),
  first_event_at TEXT,
  last_event_at TEXT,
  raw_worked_minutes INTEGER NOT NULL DEFAULT 0,
  payroll_approved_minutes INTEGER NOT NULL DEFAULT 0,
  safety_cutoff_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(employee_id, shift_start, exception_code)
);

CREATE TABLE "attendance_reporting_facts" (
  attendance_day TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  job_number TEXT,
  employee_name TEXT NOT NULL,
  location_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('PRESENT','LATE','ABSENT','REST','LEAVE','PERMISSION','ESCAPED','NOT_STARTED','INVALID','OPEN')),
  schedule_type TEXT NOT NULL,
  scheduled_start TEXT,
  scheduled_end TEXT,
  expected_minutes INTEGER,
  check_in_at TEXT,
  check_out_at TEXT,
  worked_minutes INTEGER,
  late_minutes INTEGER NOT NULL DEFAULT 0,
  early_leave_minutes INTEGER NOT NULL DEFAULT 0,
  overtime_minutes INTEGER NOT NULL DEFAULT 0,
  open INTEGER NOT NULL DEFAULT 0 CHECK (open IN (0,1)),
  exception_code TEXT,
  attendance_event_ids_json TEXT NOT NULL DEFAULT '[]',
  request_ids_json TEXT NOT NULL DEFAULT '[]',
  audit_ids_json TEXT NOT NULL DEFAULT '[]',
  calculation_source TEXT NOT NULL,
  calculation_version TEXT NOT NULL,
  historical_data_quality TEXT NOT NULL DEFAULT 'exact' CHECK (historical_data_quality IN ('exact','reconstructed','incomplete')),
  timezone TEXT NOT NULL,
  computed_at TEXT NOT NULL,
  schedule_snapshot_json TEXT NOT NULL DEFAULT '{}',
  data_quality_reason TEXT,
  PRIMARY KEY (attendance_day, employee_id)
);

CREATE TABLE audit(id TEXT PRIMARY KEY,employee_id TEXT,job_number TEXT NOT NULL,actor_name TEXT NOT NULL,action TEXT NOT NULL,result TEXT NOT NULL,reason TEXT,timestamp TEXT NOT NULL,device_id TEXT NOT NULL,ip TEXT NOT NULL,lat REAL,lng REAL,distance_meters REAL);

CREATE TABLE auth_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  user_type TEXT NOT NULL CHECK (user_type IN ('admin','employee')),
  role TEXT NOT NULL CHECK (role IN ('owner','manager','supervisor','staff')),
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE branches (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id), code TEXT NOT NULL, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(organization_id, code));

CREATE TABLE "d1_migrations"(
		id         INTEGER PRIMARY KEY AUTOINCREMENT,
		name       TEXT UNIQUE,
		applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE "daily_attendance_status" (
  attendance_day TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PRESENT','LATE','ABSENT','REST','LEAVE','PERMISSION','ESCAPED','NOT_STARTED','INVALID','OPEN')),
  check_in_at TEXT,
  check_out_at TEXT,
  schedule_type TEXT NOT NULL,
  computed_at TEXT NOT NULL,
  PRIMARY KEY (attendance_day, employee_id),
  FOREIGN KEY (employee_id) REFERENCES employees(id)
);

CREATE TABLE departments (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id), branch_id TEXT REFERENCES branches(id), code TEXT NOT NULL, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(organization_id, branch_id, code));

CREATE TABLE device_rebind_requests(id TEXT PRIMARY KEY,employee_id TEXT NOT NULL,job_number TEXT NOT NULL,employee_name TEXT NOT NULL,device_label TEXT,device_id TEXT,reason TEXT,status TEXT NOT NULL DEFAULT 'pending',created_at TEXT NOT NULL,resolved_at TEXT,resolved_by TEXT);

CREATE TABLE employee_checkout_policies(employee_id TEXT PRIMARY KEY,early_checkout_minutes INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);

CREATE TABLE employee_device_events (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  event TEXT NOT NULL,
  device_label TEXT,
  fingerprint TEXT,
  created_at TEXT NOT NULL,
  metadata TEXT,
  FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
);

CREATE TABLE employee_passkeys (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  credential_id TEXT NOT NULL UNIQUE,
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT,
  device_type TEXT,
  backed_up INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
);

CREATE TABLE employee_requests (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  request_type TEXT NOT NULL CHECK(request_type IN ('permission','leave','checkout')),
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','confirmed','cancelled')),
  requested_at TEXT NOT NULL DEFAULT (datetime('now')),
  reviewed_at TEXT,
  reviewed_by TEXT,
  confirmed_at TEXT
);

CREATE TABLE employee_webauthn_challenges (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  challenge TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('registration','authentication')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE employee_webauthn_credentials (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  credential_id TEXT NOT NULL UNIQUE,
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
);

CREATE TABLE employees (   id TEXT PRIMARY KEY,   job_number TEXT NOT NULL UNIQUE,   name TEXT NOT NULL,   pin_hash TEXT NOT NULL,   status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),   device_id TEXT,   device_label TEXT,   created_at TEXT NOT NULL,   schedule_type TEXT NOT NULL DEFAULT 'ADMIN',   rotation_start_date TEXT,   work_start_time TEXT,   work_end_time TEXT,   grace_period_minutes INTEGER NOT NULL DEFAULT 10,   role TEXT NOT NULL DEFAULT 'staff',   location_id TEXT,   rotation_days_on INTEGER,   rotation_days_off INTEGER,   specialties_json TEXT NOT NULL DEFAULT '[]',   work_days_json TEXT NOT NULL DEFAULT '[]',   avatar TEXT , avatar_key TEXT, device_fingerprint TEXT, device_bound_at TEXT, device_last_seen_at TEXT, device_binding_reset_at TEXT, is_vip INTEGER NOT NULL DEFAULT 0, auto_check_in INTEGER NOT NULL DEFAULT 0, auto_check_out INTEGER NOT NULL DEFAULT 0, early_checkout_grace_minutes INTEGER, rotation_daily_attendance_enabled INTEGER NOT NULL DEFAULT 0, rotation_daily_attendance_time TEXT, rotation_daily_attendance_grace_minutes INTEGER NOT NULL DEFAULT 0, organization_id TEXT, branch_id TEXT, department_id TEXT);

CREATE TABLE enterprise_policies (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id), branch_id TEXT REFERENCES branches(id), department_id TEXT REFERENCES departments(id), version TEXT NOT NULL, policy_json TEXT NOT NULL, effective_from TEXT NOT NULL, effective_to TEXT, active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, CHECK (effective_to IS NULL OR effective_to >= effective_from), UNIQUE(organization_id, branch_id, department_id, version));

CREATE TABLE escape_events (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  job_number TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('escaped','returned')),
  timestamp TEXT NOT NULL,
  reason TEXT,
  actor_id TEXT,
  actor_name TEXT,
  lat REAL,
  lng REAL,
  created_at TEXT NOT NULL
);

CREATE TABLE holiday_countries (code TEXT PRIMARY KEY,name TEXT NOT NULL,name_en TEXT NOT NULL,source_version TEXT NOT NULL,updated_at TEXT NOT NULL);

CREATE TABLE leave_requests (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  type TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  reviewer_id TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE locations(id TEXT PRIMARY KEY,name TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,radius_meters REAL NOT NULL);

CREATE TABLE login_rate_limits (
  subject_hash TEXT PRIMARY KEY,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  first_failed_at TEXT NOT NULL,
  locked_until TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE notification_user_state (
  notification_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (notification_id, user_id)
);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  recipient_id TEXT NOT NULL DEFAULT '',
  user_id TEXT,
  type TEXT NOT NULL DEFAULT 'info',
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT 'info',
  read_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE official_holidays (
  country_code TEXT NOT NULL,
  holiday_date TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'public',
  year INTEGER NOT NULL,
  source_version TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(country_code, holiday_date)
);

CREATE TABLE organizations (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, timezone TEXT NOT NULL DEFAULT 'Asia/Damascus', active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);

CREATE TABLE payroll_entries (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  regular_minutes INTEGER NOT NULL DEFAULT 0,
  overtime_minutes INTEGER NOT NULL DEFAULT 0,
  late_minutes INTEGER NOT NULL DEFAULT 0,
  absence_minutes INTEGER NOT NULL DEFAULT 0,
  adjustment_amount REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft',
  approved_by TEXT,
  approved_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE performance_reviews (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  attendance_score REAL NOT NULL DEFAULT 0,
  punctuality_score REAL NOT NULL DEFAULT 0,
  reliability_score REAL NOT NULL DEFAULT 0,
  overall_score REAL NOT NULL DEFAULT 0,
  notes TEXT,
  reviewer_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE recovery_rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);

CREATE TABLE report_archive_preparation (
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  attendance_day TEXT NOT NULL,
  calculation_version TEXT NOT NULL,
  timezone TEXT NOT NULL,
  prepared_at TEXT NOT NULL,
  PRIMARY KEY (period_from, attendance_day)
);

CREATE TABLE report_archives (
  report_id TEXT PRIMARY KEY,
  report_type TEXT NOT NULL CHECK (report_type IN ('attendance_daily','attendance_period','attendance_employee')),
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  employee_id TEXT,
  generated_at TEXT NOT NULL,
  generated_by TEXT NOT NULL,
  generated_by_name TEXT NOT NULL,
  report_version TEXT NOT NULL,
  data_snapshot_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'CALCULATED' CHECK (status IN ('DRAFT','CALCULATED','REVIEWED','LOCKED','DELETED')),
  file_key TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  mime_type TEXT NOT NULL,
  file_sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  locked_at TEXT,
  locked_by TEXT,
  revision INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE "requests" (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  job_number TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('permission','leave','checkout')),
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','confirmed','cancelled')),
  created_at TEXT NOT NULL
, start_date TEXT, end_date TEXT);

CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  assignee_id TEXT,
  created_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'todo',
  priority TEXT NOT NULL DEFAULT 'normal',
  due_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE violations (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning',
  occurred_at TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  reviewed_by TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE webauthn_challenges (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('registration','authentication')),
  challenge TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
);

CREATE TRIGGER notifications_recipient_contract_insert
AFTER INSERT ON notifications
BEGIN
  UPDATE notifications
  SET
    recipient_id = CASE
      WHEN NEW.recipient_id = '' THEN COALESCE(NULLIF(NEW.user_id, ''), '')
      ELSE NEW.recipient_id
    END,
    user_id = COALESCE(NULLIF(NEW.user_id, ''), NULLIF(NEW.recipient_id, '')),
    body = CASE
      WHEN NEW.body = '' AND NEW.message <> '' THEN NEW.message
      ELSE NEW.body
    END,
    message = CASE
      WHEN NEW.message = '' AND NEW.body <> '' THEN NEW.body
      ELSE NEW.message
    END,
    severity = CASE
      WHEN NEW.severity = '' THEN COALESCE(NULLIF(NEW.type, ''), 'info')
      ELSE NEW.severity
    END
  WHERE id = NEW.id;
END;

CREATE TRIGGER trg_admin_org_reference_update BEFORE UPDATE OF organization_id ON admin_accounts WHEN NEW.organization_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM organizations WHERE id=NEW.organization_id) BEGIN SELECT RAISE(ABORT, 'ADMIN_ORGANIZATION_NOT_FOUND'); END;

CREATE TRIGGER trg_employee_device_no_direct_rebind
BEFORE UPDATE OF device_id ON employees
WHEN OLD.device_id IS NOT NULL
  AND NEW.device_id IS NOT NULL
  AND NEW.device_id <> OLD.device_id
BEGIN
  SELECT RAISE(ABORT, 'DEVICE_REBIND_REQUIRES_ADMIN_RESET');
END;

CREATE TRIGGER trg_employee_device_rebind_reset
AFTER UPDATE OF device_id ON employees
WHEN OLD.device_id IS NOT NULL AND NEW.device_id IS NULL
BEGIN
  UPDATE employees
  SET device_label = NULL,
      device_fingerprint = NULL,
      device_bound_at = NULL,
      device_last_seen_at = NULL,
      device_binding_reset_at = COALESCE(device_binding_reset_at, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  WHERE id = NEW.id;

  DELETE FROM employee_passkeys WHERE employee_id = NEW.id;
  DELETE FROM webauthn_challenges WHERE employee_id = NEW.id;
  DELETE FROM auth_sessions WHERE user_id = NEW.id AND user_type = 'employee';
END;

CREATE TRIGGER trg_employees_org_reference_insert BEFORE INSERT ON employees WHEN NEW.organization_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM organizations WHERE id=NEW.organization_id) BEGIN SELECT RAISE(ABORT, 'EMPLOYEE_ORGANIZATION_NOT_FOUND'); END;

CREATE TRIGGER trg_employees_org_reference_update BEFORE UPDATE OF organization_id ON employees WHEN NEW.organization_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM organizations WHERE id=NEW.organization_id) BEGIN SELECT RAISE(ABORT, 'EMPLOYEE_ORGANIZATION_NOT_FOUND'); END;

CREATE TRIGGER trg_locations_canonicalize_exact_duplicate
AFTER INSERT ON locations
WHEN EXISTS (
  SELECT 1
  FROM locations existing
  WHERE existing.id <> NEW.id
    AND existing.name = NEW.name
    AND existing.lat = NEW.lat
    AND existing.lng = NEW.lng
    AND existing.radius_meters = NEW.radius_meters
)
BEGIN
  UPDATE employees
  SET location_id = (
    SELECT CASE
      WHEN EXISTS (
        SELECT 1 FROM locations m
        WHERE m.id = 'main'
          AND m.name = NEW.name
          AND m.lat = NEW.lat
          AND m.lng = NEW.lng
          AND m.radius_meters = NEW.radius_meters
      ) THEN 'main'
      ELSE MIN(existing.id)
    END
    FROM locations existing
    WHERE existing.id <> NEW.id
      AND existing.name = NEW.name
      AND existing.lat = NEW.lat
      AND existing.lng = NEW.lng
      AND existing.radius_meters = NEW.radius_meters
  )
  WHERE location_id = NEW.id;

  DELETE FROM locations
  WHERE id = NEW.id;
END;

CREATE TRIGGER trg_locations_protect_main_delete
BEFORE DELETE ON locations
WHEN OLD.id = 'main'
BEGIN
  SELECT RAISE(ABORT, 'لا يمكن حذف المقر الرئيسي');
END;

CREATE TRIGGER trg_locations_reassign_on_delete
BEFORE DELETE ON locations
WHEN OLD.id <> 'main'
BEGIN
  UPDATE employees
  SET location_id = 'main'
  WHERE location_id = OLD.id;
END;

CREATE TRIGGER trg_locations_sync_settings_delete
AFTER DELETE ON locations
BEGIN
  INSERT INTO settings(key,value)
  VALUES('locations', COALESCE((SELECT json_group_array(json_object('id',id,'name',name,'lat',lat,'lng',lng,'radiusMeters',radius_meters)) FROM (SELECT id,name,lat,lng,radius_meters FROM locations ORDER BY name)), '[]'))
  ON CONFLICT(key) DO UPDATE SET value=excluded.value;
END;

CREATE TRIGGER trg_locations_sync_settings_insert
AFTER INSERT ON locations
BEGIN
  INSERT INTO settings(key,value)
  VALUES('locations', COALESCE((SELECT json_group_array(json_object('id',id,'name',name,'lat',lat,'lng',lng,'radiusMeters',radius_meters)) FROM (SELECT id,name,lat,lng,radius_meters FROM locations ORDER BY name)), '[]'))
  ON CONFLICT(key) DO UPDATE SET value=excluded.value;
END;

CREATE TRIGGER trg_locations_sync_settings_update
AFTER UPDATE OF id,name,lat,lng,radius_meters ON locations
BEGIN
  INSERT INTO settings(key,value)
  VALUES('locations', COALESCE((SELECT json_group_array(json_object('id',id,'name',name,'lat',lat,'lng',lng,'radiusMeters',radius_meters)) FROM (SELECT id,name,lat,lng,radius_meters FROM locations ORDER BY name)), '[]'))
  ON CONFLICT(key) DO UPDATE SET value=excluded.value;
END;

CREATE TRIGGER trg_settings_block_used_location_delete_insert
BEFORE INSERT ON settings
WHEN NEW.key = 'locations'
  AND json_valid(NEW.value)
  AND json_type(NEW.value) = 'array'
  AND EXISTS (
    SELECT 1
    FROM employees e
    JOIN locations l ON l.id = e.location_id
    WHERE e.location_id IS NOT NULL
      AND e.location_id <> 'main'
      AND l.id <> 'main'
      AND l.id NOT IN (
        SELECT json_extract(item.value, '$.id')
        FROM json_each(NEW.value) AS item
        WHERE json_extract(item.value, '$.id') IS NOT NULL
      )
  )
BEGIN
  SELECT RAISE(ABORT, 'لا يمكن حذف هذا الموقع لأنه مرتبط بموظفين. غيّر مواقعهم أولاً ثم عاود المحاولة.');
END;

CREATE TRIGGER trg_settings_block_used_location_delete_update
BEFORE UPDATE OF value ON settings
WHEN NEW.key = 'locations'
  AND json_valid(NEW.value)
  AND json_type(NEW.value) = 'array'
  AND EXISTS (
    SELECT 1
    FROM employees e
    JOIN locations l ON l.id = e.location_id
    WHERE e.location_id IS NOT NULL
      AND e.location_id <> 'main'
      AND l.id <> 'main'
      AND l.id NOT IN (
        SELECT json_extract(item.value, '$.id')
        FROM json_each(NEW.value) AS item
        WHERE json_extract(item.value, '$.id') IS NOT NULL
      )
  )
BEGIN
  SELECT RAISE(ABORT, 'لا يمكن حذف هذا الموقع لأنه مرتبط بموظفين. غيّر مواقعهم أولاً ثم عاود المحاولة.');
END;
