import assert from "node:assert/strict";
import test from "node:test";
import { validateNewMigrationPrefixes } from "./verify-migration-prefixes.mjs";

const legacyFiles = [
  "backend/migrations/0003_first_legacy.sql",
  "backend/migrations/0003_second_legacy.sql",
  "backend/migrations/0059_latest.sql",
  "backend/migrations-stage/0000_production_tables_snapshot.sql",
  "backend/migrations-stage/0057_stage_latest.sql",
];

test("allows a new unique production and stage prefix after their own history", () => {
  const errors = validateNewMigrationPrefixes(legacyFiles, [
    "backend/migrations/0060_new_change.sql",
    "backend/migrations-stage/0060_new_change.sql",
  ]);
  assert.deepEqual(errors, []);
});

test("does not fail merely because the existing historical tree has duplicate prefixes", () => {
  assert.deepEqual(validateNewMigrationPrefixes(legacyFiles, []), []);
});

test("rejects reuse of an existing historical prefix", () => {
  const errors = validateNewMigrationPrefixes(legacyFiles, [
    "backend/migrations/0003_new_change.sql",
  ]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /must be greater than the existing maximum 0059/);
});

test("rejects duplicate prefixes among additions in the same migration directory", () => {
  const errors = validateNewMigrationPrefixes(legacyFiles, [
    "backend/migrations/0060_first_change.sql",
    "backend/migrations/0060_second_change.sql",
  ]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /also used by backend\/migrations\/0060_first_change\.sql/);
});

test("treats production and stage prefixes independently so mirrored files are allowed", () => {
  const errors = validateNewMigrationPrefixes(legacyFiles, [
    "backend/migrations/0060_new_change.sql",
    "backend/migrations-stage/0060_new_change.sql",
  ]);
  assert.deepEqual(errors, []);
});

test("requires stage additions to advance beyond the latest production prefix", () => {
  const errors = validateNewMigrationPrefixes(legacyFiles, [
    "backend/migrations-stage/0058_stage_only_change.sql",
  ]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /existing maximum 0059 across production and stage/);
});

test("rejects malformed migration names", () => {
  const errors = validateNewMigrationPrefixes(legacyFiles, [
    "backend/migrations/0060-NewChange.sql",
  ]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /expected a four-digit prefix/);
});
