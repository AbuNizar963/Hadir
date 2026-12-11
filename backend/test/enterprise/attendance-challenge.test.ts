import { test } from "node:test";
import assert from "node:assert/strict";
import { claimAttendanceChallenge } from "../../src/attendance-challenge";
import { resolveEmployeeAttendanceLocation } from "../../src/attendance-location";
import { resolveEmployeeAttendanceLocation as resolveWebEmployeeAttendanceLocation } from "../../../src/lib/attendanceLocation";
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

test("a minimal replay payload derives QR and GPS from the server-issued challenge", async () => {
  const { DB, d1 } = createTestDb();
  seedChallenge(d1);

  const result = await claimAttendanceChallenge(
    { DB: DB as any },
    { id: "emp-1", role: "staff" },
    "device-1",
    { challengeId: "challenge-123", type: "check-in" },
  );

  assert.equal(result.ok, true);
  if (result.ok && !result.replayed) {
    assert.deepEqual(result.normalizedPayload, {
      type: "check-in",
      qrCode: "qr-1",
      lat: 33.5,
      lng: 36.2,
      locationId: "main",
      deviceId: "device-1",
    });
  }
});

test("minimal replay still rejects a supplied mismatched QR code", async () => {
  const { DB, d1 } = createTestDb();
  seedChallenge(d1);

  const result = await claimAttendanceChallenge(
    { DB: DB as any },
    { id: "emp-1", role: "staff" },
    "device-1",
    { challengeId: "challenge-123", type: "check-in", qrCode: "wrong-qr" },
  );

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 403);
});

test("minimal replay rejects incomplete GPS coordinates", async () => {
  const { DB, d1 } = createTestDb();
  seedChallenge(d1);

  const result = await claimAttendanceChallenge(
    { DB: DB as any },
    { id: "emp-1", role: "staff" },
    "device-1",
    { challengeId: "challenge-123", type: "check-in", lat: 33.5 },
  );

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 400);
});

test("minimal replay rejects GPS coordinates outside the challenge drift limit", async () => {
  const { DB, d1 } = createTestDb();
  seedChallenge(d1);

  const result = await claimAttendanceChallenge(
    { DB: DB as any },
    { id: "emp-1", role: "staff" },
    "device-1",
    {
      challengeId: "challenge-123",
      type: "check-in",
      lat: 33.501,
      lng: 36.2,
    },
  );

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 403);
});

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

test("challenge creation accepts the registered device and returns a server countdown", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(
    "CREATE TABLE locations(id TEXT PRIMARY KEY,name TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,radius_meters REAL NOT NULL)",
  );
  d1.db.prepare(
    "INSERT INTO employees(id,job_number,name,status,location_id) VALUES(?,?,?,?,?)",
  ).run("emp-1", "100", "أحمد", "active", "main");
  d1.db.prepare(
    "INSERT INTO locations(id,name,lat,lng,radius_meters) VALUES(?,?,?,?,?)",
  ).run("main", "المقر", 33.5, 36.2, 150);

  const { createAttendanceChallenge } = await import("../../src/attendance-challenge");
  const response = await createAttendanceChallenge(
    new Request("https://hadir.local/api/attendance/challenge", {
      method: "POST",
      headers: { "content-type": "application/json", "x-device-id": "device-1" },
      body: JSON.stringify({
        type: "check-in",
        qrCode: "qr-1",
        lat: 33.5,
        lng: 36.2,
        deviceId: "device-1",
      }),
    }),
    { DB: DB as any },
    { id: "emp-1", role: "staff", deviceId: "device-1" },
    "device-1",
    "*",
  );

  assert.equal(response.status, 201);
  const body = await response.json() as {
    challengeId?: string;
    expiresAt?: string;
    expiresInSeconds?: number;
  };
  assert.ok(body.challengeId);
  assert.ok(Number.isFinite(Date.parse(body.expiresAt ?? "")));
  assert.equal(body.expiresInSeconds, 60);
});

test("employee location resolution never guesses among multiple workplaces", () => {
  const locations = [
    { id: "main", name: "المقر" },
    { id: "branch-2", name: "الفرع الثاني" },
  ];

  assert.equal(
    resolveEmployeeAttendanceLocation(null, locations)?.id,
    "main",
  );
  assert.equal(
    resolveEmployeeAttendanceLocation("", locations)?.id,
    "main",
  );
  assert.equal(
    resolveEmployeeAttendanceLocation("unknown", locations),
    null,
  );
  assert.equal(
    resolveEmployeeAttendanceLocation("branch-2", locations)?.id,
    "branch-2",
  );
});

test(
  "employee location resolution preserves main as the documented default and never chooses an arbitrary first row",
  () => {
  assert.equal(
    resolveEmployeeAttendanceLocation(null, [{ id: "main" }, { id: "branch" }])?.id,
    "main",
  );
  assert.equal(
    resolveEmployeeAttendanceLocation(null, [{ id: "branch" }, { id: "other" }]),
    null,
  );
  assert.equal(
    resolveEmployeeAttendanceLocation(null, [{ id: "branch" }])?.id,
    "branch",
  );
  assert.equal(resolveEmployeeAttendanceLocation(null, []), null);
});

test("challenge creation refuses to guess a workplace when multiple locations exist", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(
    "CREATE TABLE locations(id TEXT PRIMARY KEY,name TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,radius_meters REAL NOT NULL)",
  );
  d1.db.prepare(
    "INSERT INTO employees(id,job_number,name,status,location_id) VALUES(?,?,?,?,?)",
  ).run("emp-1", "100", "أحمد", "active", null);
  d1.db.prepare(
    "INSERT INTO locations(id,name,lat,lng,radius_meters) VALUES(?,?,?,?,?)",
  ).run("main", "المقر", 33.5, 36.2, 150);
  d1.db.prepare(
    "INSERT INTO locations(id,name,lat,lng,radius_meters) VALUES(?,?,?,?,?)",
  ).run("branch-2", "الفرع الثاني", 33.6, 36.3, 150);

  const { createAttendanceChallenge } = await import("../../src/attendance-challenge");
  const response = await createAttendanceChallenge(
    new Request("https://hadir.local/api/attendance/challenge", {
      method: "POST",
      headers: { "content-type": "application/json", "x-device-id": "device-1" },
      body: JSON.stringify({
        type: "check-in",
        qrCode: "qr-1",
        lat: 33.5,
        lng: 36.2,
        deviceId: "device-1",
      }),
    }),
    { DB: DB as any },
    { id: "emp-1", role: "staff", deviceId: "device-1" },
    "device-1",
    "*",
  );

  assert.equal(response.status, 409);
  const body = await response.json() as { error?: string };
  assert.match(body.error || "", /تعيين موقع عمل/);
  },
);

test(
  "web client and Worker use the same documented workplace resolution contract",
  () => {
  const locations = [
    { id: "branch-2", name: "الفرع الثاني" },
    { id: "main", name: "المقر الرئيسي" },
  ];

  assert.equal(
    resolveWebEmployeeAttendanceLocation(null, locations)?.id,
    resolveEmployeeAttendanceLocation(null, locations)?.id,
  );
  assert.equal(
    resolveWebEmployeeAttendanceLocation("missing-location", locations),
    null,
  );
  assert.equal(
    resolveWebEmployeeAttendanceLocation("branch-2", locations)?.id,
    "branch-2",
  );
});
