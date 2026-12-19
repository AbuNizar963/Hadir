-- Store a non-reversible content fingerprint beside each dedupe key without
-- duplicating notification text. Existing rows remain valid and are not backfilled.
ALTER TABLE notification_event_dedup
  ADD COLUMN idempotency_fingerprint TEXT;
