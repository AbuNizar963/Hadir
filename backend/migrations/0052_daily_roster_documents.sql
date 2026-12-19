-- Persist immutable snapshots of issued daily-roster documents.
-- The document number is derived from the AUTOINCREMENT record key, never from
-- client input or randomness. The unique constraint is the final no-duplicates
-- guard; issuance is separate from any approval workflow.
CREATE TABLE IF NOT EXISTS daily_roster_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_number TEXT UNIQUE,
  roster_month TEXT NOT NULL,
  specialty TEXT NOT NULL DEFAULT '',
  snapshot_json TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  issued_by TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_daily_roster_documents_month_issued
  ON daily_roster_documents(roster_month, issued_at DESC);

CREATE TRIGGER IF NOT EXISTS trg_daily_roster_documents_assign_number
AFTER INSERT ON daily_roster_documents
FOR EACH ROW
WHEN NEW.document_number IS NULL OR trim(NEW.document_number) = ''
BEGIN
  UPDATE daily_roster_documents
     SET document_number = 'HADIR-DYR-' || printf('%08d', NEW.id)
   WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS trg_daily_roster_documents_immutable
BEFORE UPDATE ON daily_roster_documents
FOR EACH ROW
WHEN OLD.document_number IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'issued daily-roster documents are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_daily_roster_documents_no_delete
BEFORE DELETE ON daily_roster_documents
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'issued daily-roster documents cannot be deleted');
END;
