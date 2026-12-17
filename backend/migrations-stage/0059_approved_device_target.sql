-- Bind an approved rebind request to the exact device submitted for approval.
-- A manual administrator reset leaves this value NULL and remains unrestricted.
ALTER TABLE employees ADD COLUMN device_binding_allowed_id TEXT;
