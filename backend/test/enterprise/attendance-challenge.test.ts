import { test } from "node:test";
import assert from "node:assert/strict";
import { claimAttendanceChallenge } from "../../src/attendance-challenge";
import { createTestDb } from "./d1";

function seedChallenge(
  d1: ReturnType<typeof createTestDb>["d1"],
  options: { id?: string; expiresAt?: string; usedAt?: string | null } = {},
) {
  const id = options.id ?? "challenge-123";
  const expiresAt = options.expiresAt ?? new Date(Date.now() + 60_000).toISOString();
  const usedAt = options.usedAt ?? null;
  d1.db.prepare(
    "INSERT INTO attendance_challenges(id,employee_id,device_id,type,qr_code,lat,lng,location_id,created_at,expires_at,used_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
  ).run(
    id,
    "emp-1",
    "device-1",
    "check-in",
    "qr-1",
    33.5,
    36.2,
    "main",
    new Date().toISOString(),
    expiresAt,
    usedAt,
  );
}

function payload(challengeId = "challenge-123") {
  return {
    challengeId,
    type: "check-in",
    qrCode: "qr-1",
    lat: 33.5,
    lng: 36.2,
  };
}

test("a retry of a completed challenge returns the original attendance record", async () => {
  const { DB, d1 } = createTestDb();
  seedChallenge(d1, { usedAt: new Date().toISOString() });
  d1.db.prepare(
    "INSERT INTO attendance(id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code,location_id,challenge_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run(
    "attendance-1",
    "emp-1",
    "100",
    "أحمد",
    "check-in",
    "2026-12-03T03:00:00.000Z",
    33.5,
    36.2,
    10,
    "device-1",
    "127.0.0.1",
    "qr-1",
    "main",
    "challenge-123",
  );

  const result = await claimAttendanceChallenge(
    { DB: DB as any },
    { id: "emp-1", role: "staff" },
    "device-1",
    payload(),
  );

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.replayed, true);
    assert.equal(result.record?.id, "attendance-1");
    assert.equal(result.record?.timestamp, "2026-12-03T03:00:00.000Z");
  }
});

test("a completed challenge can be reconciled after its original expiry", async () => {
  const { DB, d1 } = createTestDb();
  seedChallenge(d1, {
    expiresAt: "2026-12-01T00:00:00.000Z",
    usedAt: "2026-12-01T00:00:01.000Z",
  });
  d1.db.prepare(
    "INSERT INTO attendance(id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code,location_id,challenge_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
  ).run(
    "attendance-expired",
    "emp-1",
    "100",
    "أحمد",
    "check-in",
    "2026-12-01T00:00:01.000Z",
    33.5,
    36.2,
    10,
    "device-1",
    "127.0.0.1",
    "qr-1",
    "main",
    "challenge-123",
  );

  const result = await claimAttendanceChallenge(
    { DB: DB as any },
    { id: "emp-1", role: "staff" },
    "device-1",
    payload(),
  );
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.replayed, true);
});

test("an unused valid challenge is claimed once and a second claim without a record conflicts", async () => {
  const { DB, d1 } = createTestDb();
  seedChallenge(d1);

  const first = await claimAttendanceChallenge(
    { DB: DB as any },
    { id: "emp-1", role: "staff" },
    "device-1",
    payload(),
  );
  assert.equal(first.ok, true);
  if (first.ok) assert.equal(first.replayed, undefined);

  const second = await claimAttendanceChallenge(
    { DB: DB as any },
    { id: "emp-1", role: "staff" },
    "device-1",
    payload(),
  );
  assert.equal(second.ok, false);
  if (!second.ok) assert.equal(second.status, 409);
});

test("the attendance ledger enforces one record per server-issued challenge", () => {
  const { d1 } = createTestDb();
  const insert = d1.db.prepare(
    "INSERT INTO attendance(id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code,location_id,challenge_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  const values = [
    "attendance-unique-1",
    "emp-1",
    "100",
    "أحمد",
    "check-in",
    "2026-12-03T03:00:00.000Z",
    33.5,
    36.2,
    10,
    "device-1",
    "127.0.0.1",
    "qr-1",
    "main",
    "challenge-unique",
  ];
  insert.run(...values);
  assert.throws(
    () => insert.run(
      "attendance-unique-2",
      ...values.slice(1),
    ),
    /UNIQUE constraint failed/,
  );
});
