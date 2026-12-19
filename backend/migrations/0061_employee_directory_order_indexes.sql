-- Cover every employee-directory ordering scope without temporary sort B-trees.
-- Owner directory: no scope predicate.
CREATE INDEX IF NOT EXISTS idx_employees_directory_name_id
  ON employees(name, id);

-- Organization-only scope.
CREATE INDEX IF NOT EXISTS idx_employees_directory_org_name_id
  ON employees(organization_id, name, id);

-- Branch scope; department remains a residual filter when present.
CREATE INDEX IF NOT EXISTS idx_employees_directory_org_branch_name_id
  ON employees(organization_id, branch_id, name, id);

-- Department scope (which also resolves to its branch when one is assigned).
CREATE INDEX IF NOT EXISTS idx_employees_directory_org_branch_department_name_id
  ON employees(organization_id, branch_id, department_id, name, id);
