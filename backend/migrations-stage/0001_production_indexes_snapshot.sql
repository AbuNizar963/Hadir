-- Reconstructed from live production sqlite_master on 2026-12-03. Indexes only; isolated validation only.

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
