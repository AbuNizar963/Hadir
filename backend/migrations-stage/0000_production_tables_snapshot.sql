-- Production D1 table schema snapshot (schema only), generated 2026-12-02. Isolated validation only.

CREATE TABLE _cf_KV (
        key TEXT PRIMARY KEY,
        value BLOB
      ) WITHOUT ROWID;

CREATE TABLE admin_accounts (   id TEXT PRIMARY KEY,   username TEXT NOT NULL UNIQUE,   password_hash TEXT NOT NULL,   name TEXT NOT NULL,   role TEXT NOT NULL CHECK (role IN ('owner','manager','supervisor')),   active INTEGER NOT NULL DEFAULT 1,   created_at TEXT NOT --- TRUNCATED --- 333 chars;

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

CREATE TABLE attendance(id TEXT PRIMARY KEY,employee_id TEXT NOT NULL,job_number TEXT NOT NULL,employee_name TEXT NOT NULL,type TEXT NOT NULL,timestamp TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,distance_meters REAL NOT NULL,device_id TEXT NOT NULL,ip TEXT NOT  --- TRUNCATED --- 312 chars;

CREATE TABLE attendance_challenges (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  type TEXT NOT NULL,
  qr_code TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  location_id TEXT NOT NULL,
  created_at TEXT NOT NU --- TRUNCATED --- 306 chars;

CREATE TABLE attendance_exceptions (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  attendance_day TEXT NOT NULL,
  shift_start TEXT NOT NULL,
  shift_end TEXT NOT NULL,
  schedule_type TEXT NOT NULL,
  exception_code TEXT NOT NULL CHECK (exception_code I --- TRUNCATED --- 731 chars;

CREATE TABLE "attendance_reporting_facts" (
  attendance_day TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  job_number TEXT,
  employee_name TEXT NOT NULL,
  location_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('PRESENT','LATE','ABSENT','REST','LEAVE','P --- TRUNCATED --- 1,239 chars;

CREATE TABLE audit(id TEXT PRIMARY KEY,employee_id TEXT,job_number TEXT NOT NULL,actor_name TEXT NOT NULL,action TEXT NOT NULL,result TEXT NOT NULL,reason TEXT,timestamp TEXT NOT NULL,device_id TEXT NOT NULL,ip TEXT NOT NULL,lat REAL,lng REAL,distance_meters REAL);

CREATE TABLE auth_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  user_type TEXT NOT NULL CHECK (user_type IN ('admin','employee')),
  role TEXT NOT NULL CHECK (role IN ('owner','manager','supervisor','staff')),
   --- TRUNCATED --- 337 chars;

CREATE TABLE branches (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id), code TEXT NOT NULL, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(organization_id, code));

CREATE TABLE "daily_attendance_status" (
  attendance_day TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PRESENT','LATE','ABSENT','REST','LEAVE','PERMISSION','ESCAPED','NOT_STARTED','INVALID','OPEN')),
  check_in_at TEXT,
  --- TRUNCATED --- 441 chars;

CREATE TABLE departments (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id), branch_id TEXT REFERENCES branches(id), code TEXT NOT NULL, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), created_at TEXT NOT NU --- TRUNCATED --- 339 chars;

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
  backed_up INTEGER NOT NULL DEF --- TRUNCATED --- 389 chars;

CREATE TABLE employee_requests (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  request_type TEXT NOT NULL CHECK(request_type IN ('permission','leave','checkout')),
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved --- TRUNCATED --- 421 chars;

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
  last_used_ --- TRUNCATED --- 341 chars;

CREATE TABLE employees (   id TEXT PRIMARY KEY,   job_number TEXT NOT NULL UNIQUE,   name TEXT NOT NULL,   pin_hash TEXT NOT NULL,   status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),   device_id TEXT,   device_label TEXT,   created_at TE --- TRUNCATED --- 1,178 chars;

CREATE TABLE enterprise_policies (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id), branch_id TEXT REFERENCES branches(id), department_id TEXT REFERENCES departments(id), version TEXT NOT NULL, policy_json TEXT NOT NULL, effective_from TE --- TRUNCATED --- 561 chars;

CREATE TABLE escape_events (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  job_number TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('escaped','returned')),
  timestamp TEXT NOT NULL,
  reason TEXT,
  actor_id TE --- TRUNCATED --- 335 chars;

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
  severity TEXT NOT NU --- TRUNCATED --- 323 chars;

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
  late_minutes INTEGER NOT N --- TRUNCATED --- 476 chars;

CREATE TABLE performance_reviews (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  attendance_score REAL NOT NULL DEFAULT 0,
  punctuality_score REAL NOT NULL DEFAULT 0,
  reliability_score REAL NOT --- TRUNCATED --- 382 chars;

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
  generated --- TRUNCATED --- 780 chars;

CREATE TABLE "requests" (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  job_number TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('permission','leave','checkout')),
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pend --- TRUNCATED --- 402 chars;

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
  cre --- TRUNCATED --- 309 chars;

CREATE TABLE violations (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning',
  occurred_at TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'o --- TRUNCATED --- 333 chars;

CREATE TABLE webauthn_challenges (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('registration','authentication')),
  challenge TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (empl --- TRUNCATED --- 314 chars;
