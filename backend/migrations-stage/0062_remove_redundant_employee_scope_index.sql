-- The new directory composite index has the same (organization_id, branch_id,
-- department_id) leftmost prefix and additionally supports the directory order.
-- It supersedes the narrower index created by 0031_leave_scope_foundation.sql.
DROP INDEX IF EXISTS idx_employees_leave_scope;
