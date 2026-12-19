-- Manual rollback for 0062_remove_redundant_employee_scope_index.sql.
CREATE INDEX IF NOT EXISTS idx_employees_leave_scope
  ON employees(organization_id, branch_id, department_id);
