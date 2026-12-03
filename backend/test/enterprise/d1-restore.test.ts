import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createTestDb } from "./d1";

test("D1-compatible SQLite backup restores data, indexes, and immutable lifecycle triggers", () => {
  const source = createTestDb();
  const directory = mkdtempSync(join(tmpdir(), "hadir-d1-restore-"));
  const backupPath = join(directory, "hadir-backup.sqlite");
  let restored: DatabaseSync | undefined;

  try {
    source.d1.exec(
      "INSERT INTO employees(id,job_number,name,status) VALUES('restore-emp','9001','موظف الاستعادة','active')",
    );
    source.d1.exec(
      "INSERT INTO employee_lifecycle_events(id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at) VALUES('restore-event','restore-emp','HIRE','2026-01-01','{}','اختبار استعادة','test-admin','2026-01-01T00:00:00.000Z')",
    );

    const escapedPath = backupPath.replace(/'/g, "''");
    source.d1.exec(`VACUUM INTO '${escapedPath}'`);

    restored = new DatabaseSync(backupPath);
    restored.exec("PRAGMA foreign_keys = ON");

    const integrity = restored.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
    assert.equal(integrity.integrity_check, "ok");
    assert.deepEqual(restored.prepare("PRAGMA foreign_key_check").all(), []);

    const employee = restored.prepare(
      "SELECT id,status FROM employees WHERE id='restore-emp'",
    ).get() as { id: string; status: string } | undefined;
    assert.equal(employee?.id, "restore-emp");
    assert.equal(employee?.status, "active");

    const event = restored.prepare(
      "SELECT event_type,effective_date FROM employee_lifecycle_events WHERE id='restore-event'",
    ).get() as { event_type: string; effective_date: string } | undefined;
    assert.equal(event?.event_type, "HIRE");
    assert.equal(event?.effective_date, "2026-01-01");

    const triggers = restored.prepare(
      "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN ('employee_lifecycle_immutable_update','employee_lifecycle_immutable_delete') ORDER BY name",
    ).all() as Array<{ name: string }>;
    assert.deepEqual(triggers.map((row) => row.name), [
      "employee_lifecycle_immutable_delete",
      "employee_lifecycle_immutable_update",
    ]);

    const index = restored.prepare(
      "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_employee_lifecycle_effective'",
    ).get() as { name: string } | undefined;
    assert.equal(index?.name, "idx_employee_lifecycle_effective");

    assert.throws(() => restored!.prepare(
      "UPDATE employee_lifecycle_events SET reason='tampered' WHERE id='restore-event'",
    ).run());
    assert.throws(() => restored!.prepare(
      "DELETE FROM employee_lifecycle_events WHERE id='restore-event'",
    ).run());
  } finally {
    restored?.close();
    source.d1.db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
