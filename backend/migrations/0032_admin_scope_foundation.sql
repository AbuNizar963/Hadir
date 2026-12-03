-- Additive administrative scope foundation. Do not apply to production without approval.
ALTER TABLE admin_accounts ADD COLUMN organization_id TEXT;
ALTER TABLE admin_accounts ADD COLUMN branch_id TEXT;
ALTER TABLE admin_accounts ADD COLUMN department_id TEXT;
CREATE INDEX IF NOT EXISTS idx_admin_accounts_scope ON admin_accounts(organization_id, branch_id, department_id);
