-- Keep issued snapshots immutable while recording an administrative cancellation separately.
CREATE TABLE IF NOT EXISTS daily_roster_document_cancellations (
  document_id INTEGER PRIMARY KEY,
  cancelled_at TEXT NOT NULL,
  cancelled_by TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  FOREIGN KEY(document_id) REFERENCES daily_roster_documents(id)
);

CREATE INDEX IF NOT EXISTS idx_daily_roster_document_cancellations_time
  ON daily_roster_document_cancellations(cancelled_at DESC);

CREATE TRIGGER IF NOT EXISTS trg_daily_roster_document_cancellations_immutable_update
BEFORE UPDATE ON daily_roster_document_cancellations
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'daily roster cancellation records are immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_daily_roster_document_cancellations_no_delete
BEFORE DELETE ON daily_roster_document_cancellations
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'daily roster cancellation records cannot be deleted');
END;
