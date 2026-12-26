-- Additive, tenant-scoped diagnostic incident aggregation. Existing business data is untouched.
CREATE TABLE IF NOT EXISTS diagnostic_incidents (
  fingerprint TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  code TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('info','warning','error')),
  service TEXT NOT NULL CHECK (service IN ('frontend','worker','d1','r2')),
  phase TEXT NOT NULL DEFAULT '',
  operation TEXT NOT NULL DEFAULT '',
  route TEXT NOT NULL DEFAULT '/',
  request_id TEXT,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  event_count INTEGER NOT NULL DEFAULT 1 CHECK (event_count > 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','acknowledged','resolved'))
);
CREATE INDEX IF NOT EXISTS idx_diagnostic_incidents_org_last_seen
  ON diagnostic_incidents(organization_id,last_seen DESC);
CREATE INDEX IF NOT EXISTS idx_diagnostic_incidents_status_level
  ON diagnostic_incidents(status,level,last_seen DESC);
