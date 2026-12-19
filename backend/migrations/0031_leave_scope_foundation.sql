-- Additive leave-scope foundation. Never apply to production without an approved rollout.
ALTER TABLE employees ADD COLUMN organization_id TEXT;
ALTER TABLE employees ADD COLUMN branch_id TEXT;
ALTER TABLE employees ADD COLUMN department_id TEXT;
CREATE INDEX IF NOT EXISTS idx_employees_leave_scope ON employees(organization_id, branch_id, department_id);
