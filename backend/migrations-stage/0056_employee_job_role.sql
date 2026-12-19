-- Store the employee's human-facing rank/role separately from the security role.
ALTER TABLE employees ADD COLUMN job_role TEXT;
