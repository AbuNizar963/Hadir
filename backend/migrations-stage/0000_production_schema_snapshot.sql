-- Schema-only snapshot generated from the live Hadir D1 database on 2026-12-02.

-- This file is for isolated rollout validation only; never apply it to production.

-- It intentionally excludes row data and the D1 migration ledger.

CREATE TABLE _cf_KV (
        key TEXT PRIMARY KEY,
        value BLOB
      ) WITHOUT ROWID;

CREATE TABLE admin_accounts (   id TEXT PRIMARY KEY,   username TEXT NOT NULL UNIQUE,   password_hash TEXT NOT NULL,   name TEXT NOT NULL,   role TEXT NOT --- TRUNCATED --- 333 chars;

CREATE TABLE ai_insights (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  scope_id TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TE --- TRUNCATED --- 243 chars;

CREATE TABLE anomaly_events (
  id TEXT PRIMARY KEY,
  employee_id TEXT,
  type TEXT NOT NULL,
  score REAL NOT NULL DEFAULT 0,
  evidence TEXT,
   --- TRUNCATED --- 232 chars;

CREATE TABLE attendance(id TEXT PRIMARY KEY,employee_id TEXT NOT NULL,job_number TEXT NOT NULL,employee_name TEXT NOT NULL,type TEXT NOT NULL,timestamp TE --- TRUNCATED --- 312 chars;

CREATE TABLE attendance_challenges (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  type TEXT NOT NULL,
  qr_code T --- TRUNCATED --- 306 chars;

CREATE TABLE attendance_exceptions (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  attendance_day TEXT NOT NULL,
  shift_start TEXT NOT NULL, --- TRUNCATED --- 731 chars;

CREATE TABLE "attendance_reporting_facts" (
  attendance_day TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  job_number TEXT,
  employee_name TEXT N --- TRUNCATED --- 1,239 chars;

CREATE TABLE audit(id TEXT PRIMARY KEY,employee_id TEXT,job_number TEXT NOT NULL,actor_name TEXT NOT NULL,action TEXT NOT NULL,result TEXT NOT NULL,reason --- TRUNCATED --- 264 chars;

CREATE TABLE auth_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  user_type TEXT NOT NULL CHECK (user_ --- TRUNCATED --- 337 chars;

CREATE TABLE branches (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id), code TEXT NOT NULL, name TEXT NOT NULL, active INT --- TRUNCATED --- 285 chars;

CREATE TABLE "daily_attendance_status" (
  attendance_day TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PRESE --- TRUNCATED --- 441 chars;

CREATE TABLE departments (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id), branch_id TEXT REFERENCES branches(id), code TE --- TRUNCATED --- 339 chars;

CREATE TABLE device_rebind_requests(id TEXT PRIMARY KEY,employee_id TEXT NOT NULL,job_number TEXT NOT NULL,employee_name TEXT NOT NULL,device_label TEXT,d --- TRUNCATED --- 278 chars;

CREATE TABLE employee_checkout_policies(employee_id TEXT PRIMARY KEY,early_checkout_minutes INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);

CREATE TABLE employee_device_events (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  event TEXT NOT NULL,
  device_label TEXT,
  fingerprint  --- TRUNCATED --- 271 chars;

CREATE TABLE employee_passkeys (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  credential_id TEXT NOT NULL UNIQUE,
  public_key BLOB NOT NULL --- TRUNCATED --- 389 chars;

CREATE TABLE employee_requests (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  request_type TEXT NOT NULL CHECK(request_type IN ('permission',' --- TRUNCATED --- 421 chars;

CREATE TABLE employee_webauthn_challenges (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  challenge TEXT NOT NULL,
  purpose TEXT NOT NULL CH --- TRUNCATED --- 256 chars;

CREATE TABLE employee_webauthn_credentials (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  credential_id TEXT NOT NULL UNIQUE,
  public_key BL --- TRUNCATED --- 341 chars;

CREATE TABLE employees (   id TEXT PRIMARY KEY,   job_number TEXT NOT NULL UNIQUE,   name TEXT NOT NULL,   pin_hash TEXT NOT NULL,   status TEXT NOT NUL --- TRUNCATED --- 1,178 chars;

CREATE TABLE enterprise_policies (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id), branch_id TEXT REFERENCES branches(id), --- TRUNCATED --- 561 chars;

CREATE TABLE escape_events (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  job_number TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  status  --- TRUNCATED --- 335 chars;

CREATE TABLE holiday_countries (code TEXT PRIMARY KEY,name TEXT NOT NULL,name_en TEXT NOT NULL,source_version TEXT NOT NULL,updated_at TEXT NOT NULL);

CREATE TABLE leave_requests (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  type TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT N --- TRUNCATED --- 283 chars;

CREATE TABLE locations(id TEXT PRIMARY KEY,name TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,radius_meters REAL NOT NULL);

CREATE TABLE login_rate_limits (
  subject_hash TEXT PRIMARY KEY,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  first_failed_at TEXT NOT NULL,
  lo --- TRUNCATED --- 194 chars;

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
  t --- TRUNCATED --- 323 chars;

CREATE TABLE official_holidays (
  country_code TEXT NOT NULL,
  holiday_date TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'publ --- TRUNCATED --- 282 chars;

CREATE TABLE organizations (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, timezone TEXT NOT NULL DEFAULT 'Asia/Damascus', active IN --- TRUNCATED --- 254 chars;

CREATE TABLE payroll_entries (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  regula --- TRUNCATED --- 476 chars;

CREATE TABLE performance_reviews (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  at --- TRUNCATED --- 382 chars;

CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TE --- TRUNCATED --- 217 chars;

CREATE TABLE recovery_rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL
);

CREATE TABLE report_archive_preparation (
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  attendance_day TEXT NOT NULL,
  calculation_versio --- TRUNCATED --- 267 chars;

CREATE TABLE report_archives (
  report_id TEXT PRIMARY KEY,
  report_type TEXT NOT NULL CHECK (report_type IN ('attendance_daily','attendance_period',' --- TRUNCATED --- 780 chars;

CREATE TABLE "requests" (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  job_number TEXT NOT NULL,
  type TEX --- TRUNCATED --- 402 chars;

CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  assignee_id TEXT,
  created_by TEXT NOT NULL,
  status TEXT --- TRUNCATED --- 309 chars;

CREATE TABLE violations (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning',
  occ --- TRUNCATED --- 333 chars;

CREATE TABLE webauthn_challenges (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('registration','authenticat --- TRUNCATED --- 314 chars;

CREATE INDEX idx_admin_accounts_scope ON admin_accounts(organization_id, branch_id, department_id);

CREATE INDEX idx_ai_insights_scope ON ai_insights(scope, scope_id, created_at DESC);

CREATE INDEX idx_anomaly_status ON anomaly_events(status, detected_at DESC);

CREATE INDEX idx_attendance_challenges_employee_created
  ON attendance_challenges(employee_id, created_at DESC);

CREATE INDEX idx_attendance_challenges_expiry
  ON attendance_challenges(expires_at, used_at);

CREATE INDEX idx_attendance_employee_time ON attendance(employee_id,timestamp DESC);

CREATE INDEX idx_attendance_exceptions_cutoff ON attendance_exceptions(safety_cutoff_at,state);

CREATE INDEX idx_attendance_exceptions_day_state ON attendance_exceptions(attendance_day,state);

CREATE INDEX idx_attendance_exceptions_employee ON attendance_exceptions(employee_id,created_at DESC);

CREATE INDEX idx_attendance_reporting_facts_day_status
  ON attendance_reporting_facts(attendance_day, status);

CREATE INDEX idx_attendance_reporting_facts_employee_day
  ON attendance_reporting_facts(employee_id, attendance_day DESC);

CREATE INDEX idx_attendance_reporting_facts_exception
  ON attendance_reporting_facts(attendance_day, exception_code);

CREATE INDEX idx_attendance_reporting_facts_location_day
  ON attendance_reporting_facts(location_id, attendance_day);

CREATE INDEX idx_attendance_reporting_facts_quality
  ON attendance_reporting_facts(attendance_day,historical_data_quality);

CREATE INDEX idx_attendance_time ON attendance(timestamp DESC);

CREATE INDEX idx_attendance_timestamp
  ON attendance(timestamp);

CREATE INDEX idx_audit_time ON audit(timestamp DESC);

CREATE INDEX idx_auth_sessions_active ON auth_sessions(token_hash, revoked_at);

CREATE INDEX idx_auth_sessions_revoked ON auth_sessions(token_hash, revoked_at);

CREATE INDEX idx_auth_sessions_user ON auth_sessions(user_id, user_type);

CREATE INDEX idx_branches_org ON branches(organization_id, active);

CREATE INDEX idx_daily_attendance_status_day_employee
  ON daily_attendance_status(attendance_day, employee_id);

CREATE INDEX idx_daily_attendance_status_day_status
  ON daily_attendance_status(attendance_day, status);

CREATE INDEX idx_daily_attendance_status_employee_day
  ON daily_attendance_status(employee_id, attendance_day DESC);

CREATE INDEX idx_departments_org_branch ON departments(organization_id, branch_id, active);

CREATE INDEX idx_employee_checkout_policy_updated ON employee_checkout_policies(updated_at DESC);

CREATE INDEX idx_employee_device_events_employee
  ON employee_device_events(employee_id,created_at DESC);

CREATE INDEX idx_employee_device_fingerprint
  ON employees(device_fingerprint);

CREATE INDEX idx_employee_device_reset ON employees(device_binding_reset_at);

CREATE INDEX idx_employee_passkeys_employee
  ON employee_passkeys(employee_id);

CREATE INDEX idx_employee_requests_employee ON employee_requests(employee_id, requested_at DESC);

CREATE INDEX idx_employee_requests_status ON employee_requests(status, requested_at DESC);

CREATE INDEX idx_employee_webauthn_employee
  ON employee_webauthn_credentials(employee_id);

CREATE INDEX idx_employees_device_fingerprint
  ON employees(device_fingerprint);

CREATE INDEX idx_employees_leave_scope ON employees(organization_id, branch_id, department_id);

CREATE INDEX idx_enterprise_policies_scope ON enterprise_policies(organization_id, branch_id, department_id, active, effective_from);

CREATE INDEX idx_escape_employee_time ON escape_events(employee_id, timestamp DESC);

CREATE INDEX idx_escape_status ON escape_events(status);

CREATE INDEX idx_escape_time ON escape_events(timestamp DESC);

CREATE INDEX idx_leave_employee ON leave_requests(employee_id, start_date DESC);

CREATE INDEX idx_leave_requests_employee_dates
  ON leave_requests(employee_id, start_date, end_date);

CREATE UNIQUE INDEX idx_locations_exact_unique
ON locations(name, lat, lng, radius_meters);

CREATE INDEX idx_login_rate_limits_locked_until
  ON login_rate_limits(locked_until);

CREATE INDEX idx_notification_user_state_notification
  ON notification_user_state(notification_id);

CREATE INDEX idx_notification_user_state_user_deleted
  ON notification_user_state(user_id, deleted_at);

CREATE INDEX idx_notifications_recipient
  ON notifications(recipient_id, read_at, created_at DESC);

CREATE INDEX idx_notifications_user_created
  ON notifications(user_id, created_at DESC);

CREATE INDEX idx_official_holidays_year
  ON official_holidays(country_code, year, holiday_date);

CREATE INDEX idx_payroll_employee ON payroll_entries(employee_id, period_end DESC);

CREATE INDEX idx_performance_employee ON performance_reviews(employee_id, period_end DESC);

CREATE INDEX idx_push_subscriptions_user ON push_subscriptions(user_id);

CREATE INDEX idx_report_archive_preparation_period
  ON report_archive_preparation(period_from, period_to, calculation_version, timezone);

CREATE INDEX idx_report_archives_employee_period
  ON report_archives(employee_id, period_from, period_to);

CREATE INDEX idx_report_archives_period
  ON report_archives(period_from, period_to, report_type);

CREATE UNIQUE INDEX idx_report_archives_snapshot_revision
  ON report_archives(report_type, period_from, period_to, COALESCE(employee_id, ''), data_snapshot_hash, revision);

CREATE INDEX idx_report_archives_status
  ON report_archives(status, created_at);

CREATE INDEX idx_requests_created
  ON requests(created_at DESC);

CREATE INDEX idx_requests_employee ON requests(employee_id, created_at DESC);

CREATE INDEX idx_requests_employee_dates
  ON requests(employee_id, start_date, end_date);

CREATE INDEX idx_requests_status ON requests(status);

CREATE INDEX idx_requests_status_type_dates
  ON requests(status, type, start_date, end_date, employee_id);

CREATE UNIQUE INDEX idx_single_owner ON admin_accounts(role) WHERE role='owner';

CREATE INDEX idx_tasks_assignee ON tasks(assignee_id, status, due_at);

CREATE INDEX idx_violations_employee ON violations(employee_id, occurred_at DESC);

CREATE INDEX idx_violations_status ON violations(status, occurred_at DESC);

CREATE INDEX idx_webauthn_challenge_employee
  ON employee_webauthn_challenges(employee_id,purpose,expires_at);

CREATE INDEX idx_webauthn_challenges_employee_kind
  ON webauthn_challenges(employee_id, kind);

CREATE INDEX n1 ON notifications(recipient_id,created_at DESC);

CREATE INDEX v1 ON violations(employee_id,occurred_at DESC);

CREATE TRIGGER notifications_recipient_contract_insert
AFTER INSERT ON notifications
BEGIN
  UPDATE notifications
  SET
    recipient_id = CASE
     --- TRUNCATED --- 706 chars;

CREATE TRIGGER trg_admin_org_reference_update BEFORE UPDATE OF organization_id ON admin_accounts WHEN NEW.organization_id IS NOT NULL AND NOT EXISTS (SELE --- TRUNCATED --- 270 chars;

CREATE TRIGGER trg_employee_device_no_direct_rebind
BEFORE UPDATE OF device_id ON employees
WHEN OLD.device_id IS NOT NULL
  AND NEW.device_id IS NOT N --- TRUNCATED --- 262 chars;

CREATE TRIGGER trg_employee_device_rebind_reset
AFTER UPDATE OF device_id ON employees
WHEN OLD.device_id IS NOT NULL AND NEW.device_id IS NULL
BEGIN
 --- TRUNCATED --- 623 chars;

CREATE TRIGGER trg_employees_org_reference_insert BEFORE INSERT ON employees WHEN NEW.organization_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM organizat --- TRUNCATED --- 253 chars;

CREATE TRIGGER trg_employees_org_reference_update BEFORE UPDATE OF organization_id ON employees WHEN NEW.organization_id IS NOT NULL AND NOT EXISTS (SELEC --- TRUNCATED --- 272 chars;

CREATE TRIGGER trg_locations_canonicalize_exact_duplicate
AFTER INSERT ON locations
WHEN EXISTS (
  SELECT 1
  FROM locations existing
  WHERE existi --- TRUNCATED --- 953 chars;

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
  SET location_id = 'main --- TRUNCATED --- 182 chars;

CREATE TRIGGER trg_locations_sync_settings_delete
AFTER DELETE ON locations
BEGIN
  INSERT INTO settings(key,value)
  VALUES('locations', COALESCE((SE --- TRUNCATED --- 395 chars;

CREATE TRIGGER trg_locations_sync_settings_insert
AFTER INSERT ON locations
BEGIN
  INSERT INTO settings(key,value)
  VALUES('locations', COALESCE((SE --- TRUNCATED --- 395 chars;

CREATE TRIGGER trg_locations_sync_settings_update
AFTER UPDATE OF id,name,lat,lng,radius_meters ON locations
BEGIN
  INSERT INTO settings(key,value)
  --- TRUNCATED --- 428 chars;

CREATE TRIGGER trg_settings_block_used_location_delete_insert
BEFORE INSERT ON settings
WHEN NEW.key = 'locations'
  AND json_valid(NEW.value)
  AND j --- TRUNCATED --- 669 chars;

CREATE TRIGGER trg_settings_block_used_location_delete_update
BEFORE UPDATE OF value ON settings
WHEN NEW.key = 'locations'
  AND json_valid(NEW.value --- TRUNCATED --- 678 chars;
