-- Add an optional official contact number for employee records.
ALTER TABLE employees ADD COLUMN phone TEXT NOT NULL DEFAULT '';
