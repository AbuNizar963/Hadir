-- Preserve the HR leave lifecycle event stream and approved permission instants.
-- These records are historical evidence; corrections must be represented by new events.
CREATE TRIGGER IF NOT EXISTS hr_leave_request_events_immutable_update
BEFORE UPDATE ON hr_leave_request_events
BEGIN
  SELECT RAISE(ABORT, 'HR_LEAVE_REQUEST_EVENTS_APPEND_ONLY');
END;

CREATE TRIGGER IF NOT EXISTS hr_leave_request_events_immutable_delete
BEFORE DELETE ON hr_leave_request_events
BEGIN
  SELECT RAISE(ABORT, 'HR_LEAVE_REQUEST_EVENTS_APPEND_ONLY');
END;

CREATE TRIGGER IF NOT EXISTS request_time_intervals_immutable_update
BEFORE UPDATE ON request_time_intervals
BEGIN
  SELECT RAISE(ABORT, 'REQUEST_TIME_INTERVALS_APPEND_ONLY');
END;

CREATE TRIGGER IF NOT EXISTS request_time_intervals_immutable_delete
BEFORE DELETE ON request_time_intervals
BEGIN
  SELECT RAISE(ABORT, 'REQUEST_TIME_INTERVALS_APPEND_ONLY');
END;

CREATE TRIGGER IF NOT EXISTS enterprise_audit_log_immutable_update
BEFORE UPDATE ON enterprise_audit_log
BEGIN
  SELECT RAISE(ABORT, 'ENTERPRISE_AUDIT_LOG_APPEND_ONLY');
END;

CREATE TRIGGER IF NOT EXISTS enterprise_audit_log_immutable_delete
BEFORE DELETE ON enterprise_audit_log
BEGIN
  SELECT RAISE(ABORT, 'ENTERPRISE_AUDIT_LOG_APPEND_ONLY');
END;
