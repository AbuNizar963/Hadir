import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import { mapLegacySource, mirrorLegacyAttendanceEvent } from "../../src/enterprise/mirror";
import { listTimeEvents } from "../../src/enterprise/repository";

test("legacy sources map to explicit provenance sources", () => {
  assert.equal(mapLegacySource("vip-auto", true), "VIP");
  assert.equal(mapLegacySource("scheduled-automatic", true), "AUTO");
  assert.equal(mapLegacySource("manager-attendance", true), "ADMIN");
  assert.equal(mapLegacySource("flutter-mobile", false), "MOBILE");
  assert.equal(mapLegacySource("VIP", false), "WEB");
  assert.equal(mapLegacySource("AUTO_DIRECT", false), "WEB");
  assert.equal(mapLegacySource("ADMIN_DIRECT", false), "WEB");
  assert.equal(mapLegacySource("", false), "WEB");
});

test("legacy attendance is mirrored exactly once", async () => {
  const d1 = createTestDb();
  d1.DB.exec("INSERT INTO employees(id,job_number,name,status) VALUES('emp-1','100','أحمد','active')");
  const input = {
    id: "legacy-event-1",
    employeeId: "emp-1",
    type: "check-in" as const,
    timestamp: "2026-03-02T06:00:00.000Z",
    timezone: "Asia/Damascus",
    sourceHint: "vip-auto",
    internal: true,
    deviceId: "device-1",
    ip: "1.2.3.4",
    requestId: "request-1",
    actorId: "manager-1",
    actorRole: "manager",
    actorName: "مدير النظام",
  };
  await mirrorLegacyAttendanceEvent(d1.DB as any, input);
  await mirrorLegacyAttendanceEvent(d1.DB as any, input);
  const events = await listTimeEvents(d1.DB as any, { employeeId: "emp-1", from: "2026-03-01", to: "2026-03-03" });
  assert.equal(events.length, 1);
  assert.equal(events[0].source, "VIP");
  assert.equal(events[0].eventId, "legacy:legacy-event-1");
  assert.equal(events[0].provenance.ruleId, "legacy-attendance-write-through");
  assert.equal(events[0].provenance.requestId, "request-1");
  assert.equal(events[0].provenance.actorId, "manager-1");
  assert.equal(events[0].provenance.actorRole, "manager");
  assert.equal(events[0].provenance.actorName, "مدير النظام");
  assert.equal(events[0].provenance.note, "legacy attendance write-through; QR proof validated server-side");
  assert.equal(events[0].provenance.note?.includes("CENTRAL_ENGINE"), false);
});

test("mirror failure never breaks the legacy write path", async () => {
  const d1 = createTestDb();
  d1.d1.db.exec("DROP TABLE raw_time_events");
  await assert.doesNotReject(
    mirrorLegacyAttendanceEvent(d1.DB as any, {
      id: "legacy-event-2",
      employeeId: "emp-1",
      type: "check-out",
      timestamp: "2026-03-02T14:00:00.000Z",
      timezone: "Asia/Damascus",
      sourceHint: "",
      internal: false,
      deviceId: "device-1",
      ip: "1.2.3.4",
      requestId: "request-2",
    }),
  );
});
