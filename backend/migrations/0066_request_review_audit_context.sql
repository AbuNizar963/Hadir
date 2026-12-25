-- Enrich legacy permission/request review audit records without rewriting
-- historical decisions. New decisions record the full transition context.
ALTER TABLE request_review_audit ADD COLUMN previous_status TEXT;
ALTER TABLE request_review_audit ADD COLUMN next_status TEXT;
ALTER TABLE request_review_audit ADD COLUMN reason TEXT;
ALTER TABLE request_review_audit ADD COLUMN reviewer_role TEXT;
