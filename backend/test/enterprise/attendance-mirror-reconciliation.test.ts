import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import { listTimeEvents } from "../../src/enterprise/repository";
import { reconcileLegacyAttendanceEvents } from "../../src/attendance-mirror-reconciliation";

test("scheduled attendance mirror reconciliation repairs missing legacy events once", async () => {
  const d1 = createTestDb();
  d1.DB.exec("INSERT INTO employees(id,job_number,name,status) VALUES('emp-1','100','أحمد','active')");
  d1.DB.exec(
    "INSERT INTO attendance(id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code,location_id,challenge_id) VALUES('legacy-repair-1','emp-1','100','أحمد','check-in','2026-03-02T06:00:00.000Z',0,0,0,'AUTO_VIP','1.2.3.4','AUTO_VIP','main',NULL)",
  );
  d1.DB.exec(
    "INSERT INTO timezone_history(id,timezone,effective_from,effective_to,reason,changed_by,created_at) VALUES('tz-1','Asia/Damascus','2026-03-01T00:00:00.000Z',NULL,'test','owner','2026-03-01T00:00:00.000Z')",
  );

  const env = { DB: d1.DB as any, APP_TIMEZONE: "UTC" };
  const first = await reconcileLegacyAttendanceEvents(env, {
    now: new Date("2026-03-03T00:00:00.000Z"),
  });
  assert.deepEqual(first, { scanned: 1, mirrored: 1, failed: 0 });

  const events = await listTimeEvents(d1.DB as any, {
    employeeId: "emp-1",
    from: "2026-03-01T00:00:00.000Z",
    to: "2026-03-04T00:00:00.000Z",
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].eventId, "legacy:legacy-repair-1");
  assert.equal(events[0].source, "VIP");
  assert.equal(events[0].timezone, "Asia/Damascus");
  assert.equal(events[0].provenance.ruleId, "legacy-attendance-reconciliation");

  const second = await reconcileLegacyAttendanceEvents(env, {
    now: new Date("2026-03-03T00:05:00.000Z"),
  });
  assert.deepEqual(second, { scanned: 0, mirrored: 0, failed: 0 });
});

test("attendance mirror reconciliation fails closed when the enterprise schema is absent", async () => {
  const d1 = createTestDb();
  d1.DB.exec("DROP TABLE raw_time_events");
  const result = await reconcileLegacyAttendanceEvents(
    { DB: d1.DB as any, APP_TIMEZONE: "Asia/Damascus" },
    { now: new Date("2026-03-03T00:00:00.000Z") },
  );
  assert.equal(result.unavailable, true);
  assert.equal(result.mirrored, 0);
});
