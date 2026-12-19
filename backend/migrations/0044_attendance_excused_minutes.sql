-- Preserve approved permission and hourly-leave minutes in the
-- professional attendance fact layer so reports can explain adjusted totals.
ALTER TABLE attendance_reporting_facts
  ADD COLUMN permission_minutes INTEGER NOT NULL DEFAULT 0;

ALTER TABLE attendance_reporting_facts
  ADD COLUMN hourly_leave_minutes INTEGER NOT NULL DEFAULT 0;

ALTER TABLE attendance_reporting_facts
  ADD COLUMN approved_excused_minutes INTEGER NOT NULL DEFAULT 0;
