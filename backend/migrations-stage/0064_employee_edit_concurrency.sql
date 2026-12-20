-- Optimistic concurrency tokens for employee profile and effective-dated schedules.
-- Technical device/attendance writes do not invalidate an open employee edit form.
ALTER TABLE employees ADD COLUMN profile_version TEXT NOT NULL DEFAULT 'initial';
ALTER TABLE employees ADD COLUMN schedule_version TEXT NOT NULL DEFAULT 'initial';

CREATE TRIGGER IF NOT EXISTS employee_profile_version_after_update
AFTER UPDATE OF
  job_number, name, phone, pin_hash, status, role, job_role,
  location_id, organization_id, branch_id, department_id,
  schedule_type, rotation_start_date, work_start_time, work_end_time,
  grace_period_minutes, rotation_days_on, rotation_days_off,
  rotation_daily_attendance_enabled, rotation_daily_attendance_time,
  rotation_daily_attendance_grace_minutes, work_days_json, specialties_json,
  is_vip, auto_check_in, auto_check_out
ON employees
WHEN NEW.profile_version IS OLD.profile_version
 AND (
  NEW.job_number IS NOT OLD.job_number OR
  NEW.name IS NOT OLD.name OR
  NEW.phone IS NOT OLD.phone OR
  NEW.pin_hash IS NOT OLD.pin_hash OR
  NEW.status IS NOT OLD.status OR
  NEW.role IS NOT OLD.role OR
  NEW.job_role IS NOT OLD.job_role OR
  NEW.location_id IS NOT OLD.location_id OR
  NEW.organization_id IS NOT OLD.organization_id OR
  NEW.branch_id IS NOT OLD.branch_id OR
  NEW.department_id IS NOT OLD.department_id OR
  NEW.schedule_type IS NOT OLD.schedule_type OR
  NEW.rotation_start_date IS NOT OLD.rotation_start_date OR
  NEW.work_start_time IS NOT OLD.work_start_time OR
  NEW.work_end_time IS NOT OLD.work_end_time OR
  NEW.grace_period_minutes IS NOT OLD.grace_period_minutes OR
  NEW.rotation_days_on IS NOT OLD.rotation_days_on OR
  NEW.rotation_days_off IS NOT OLD.rotation_days_off OR
  NEW.rotation_daily_attendance_enabled IS NOT OLD.rotation_daily_attendance_enabled OR
  NEW.rotation_daily_attendance_time IS NOT OLD.rotation_daily_attendance_time OR
  NEW.rotation_daily_attendance_grace_minutes IS NOT OLD.rotation_daily_attendance_grace_minutes OR
  NEW.work_days_json IS NOT OLD.work_days_json OR
  NEW.specialties_json IS NOT OLD.specialties_json OR
  NEW.is_vip IS NOT OLD.is_vip OR
  NEW.auto_check_in IS NOT OLD.auto_check_in OR
  NEW.auto_check_out IS NOT OLD.auto_check_out
 )
BEGIN
  UPDATE employees
     SET profile_version = lower(hex(randomblob(16)))
   WHERE id = NEW.id
     AND profile_version = OLD.profile_version;
END;

CREATE TRIGGER IF NOT EXISTS schedule_assignments_version_after_insert
AFTER INSERT ON schedule_assignments
BEGIN
  UPDATE employees
     SET schedule_version = lower(hex(randomblob(16)))
   WHERE id = NEW.employee_id;
END;

CREATE TRIGGER IF NOT EXISTS schedule_assignments_version_after_update
AFTER UPDATE ON schedule_assignments
WHEN NEW.employee_id IS NOT OLD.employee_id
  OR NEW.effective_from IS NOT OLD.effective_from
  OR NEW.effective_to IS NOT OLD.effective_to
  OR NEW.schedule_json IS NOT OLD.schedule_json
  OR NEW.policy_version IS NOT OLD.policy_version
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.created_by IS NOT OLD.created_by
  OR NEW.reason IS NOT OLD.reason
  OR NEW.supersedes_id IS NOT OLD.supersedes_id
BEGIN
  UPDATE employees
     SET schedule_version = lower(hex(randomblob(16)))
   WHERE id = OLD.employee_id;
  UPDATE employees
     SET schedule_version = lower(hex(randomblob(16)))
   WHERE id = NEW.employee_id
     AND NEW.employee_id IS NOT OLD.employee_id;
END;

CREATE TRIGGER IF NOT EXISTS schedule_assignments_version_after_delete
AFTER DELETE ON schedule_assignments
BEGIN
  UPDATE employees
     SET schedule_version = lower(hex(randomblob(16)))
   WHERE id = OLD.employee_id;
END;


CREATE TRIGGER IF NOT EXISTS employee_checkout_policy_version_after_insert
AFTER INSERT ON employee_checkout_policies
BEGIN
  UPDATE employees
     SET profile_version = lower(hex(randomblob(16)))
   WHERE id = NEW.employee_id;
END;

CREATE TRIGGER IF NOT EXISTS employee_checkout_policy_version_after_update
AFTER UPDATE ON employee_checkout_policies
WHEN NEW.employee_id IS NOT OLD.employee_id
  OR NEW.early_checkout_minutes IS NOT OLD.early_checkout_minutes
  OR NEW.updated_at IS NOT OLD.updated_at
BEGIN
  UPDATE employees
     SET profile_version = lower(hex(randomblob(16)))
   WHERE id = OLD.employee_id;
  UPDATE employees
     SET profile_version = lower(hex(randomblob(16)))
   WHERE id = NEW.employee_id
     AND NEW.employee_id IS NOT OLD.employee_id;
END;

CREATE TRIGGER IF NOT EXISTS employee_checkout_policy_version_after_delete
AFTER DELETE ON employee_checkout_policies
BEGIN
  UPDATE employees
     SET profile_version = lower(hex(randomblob(16)))
   WHERE id = OLD.employee_id;
END;
