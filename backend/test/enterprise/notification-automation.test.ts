import assert from "node:assert/strict";
import test from "node:test";
import { createTestDb } from "./d1";
import {
  dailyRosterEmployeeIds,
  dailyRosterSnapshot,
} from "../../src/daily-roster-approval";
import {
  getEmployeeShiftBatch,
  notificationAutomationErrorDetails,
  saveEmployeeShiftCursor,
  runAttendanceNotifications,
  runShiftNotifications,
} from "../../src/notification-automation";

test("scheduled shift reminders use effective schedules and deduplicate repeated cron ticks", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(`
    INSERT INTO employees(
      id,job_number,name,status,schedule_type,work_start_time,work_end_time,
      work_days_json,grace_period_minutes
    ) VALUES(
      'employee-1','1001','موظف الاختبار','active','ADMIN',
      '09:20','17:20','[0,1,2,3,4,5,6]',10
    );
    INSERT INTO settings(key,value) VALUES('timezone','"UTC"');
    INSERT INTO schedule_assignments(
      id,employee_id,effective_from,effective_to,schedule_json,
      policy_version,created_at,created_by,reason
    ) VALUES(
      'schedule-1','employee-1','2026-12-14',NULL,
      '{"kind":"FIXED","workDays":[0,1,2,3,4,5,6],"segments":[{"start":"09:20","end":"17:20"}],"timezone":"UTC","graceMinutes":10}',
      'policy-default-1.0.0','2026-12-01T00:00:00.000Z','owner-1','اختبار التذكير'
    );
    CREATE TABLE IF NOT EXISTS anomaly_events(
      id TEXT PRIMARY KEY,
      employee_id TEXT,
      type TEXT NOT NULL,
      score REAL,
      evidence TEXT,
      detected_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new'
    );
  `);

  const now = new Date("2026-12-14T09:00:00.000Z");
  const first = await runAttendanceNotifications({ DB: DB as any }, now);
  const second = await runAttendanceNotifications({ DB: DB as any }, now);
  assert.ok(first.shiftNotifications >= 1);
  assert.equal(second.shiftNotifications, 0);

  const notice = await DB.prepare(
    "SELECT recipient_id AS recipientId,title,type FROM notifications WHERE recipient_id='employee-1' LIMIT 1",
  ).first<any>();
  assert.equal(notice?.recipientId, "employee-1");
  assert.equal(notice?.title, "تذكير بموعد الدوام");
  assert.equal(notice?.type, "shift-reminder");
  assert.equal(
    Number((await DB.prepare("SELECT COUNT(*) AS count FROM notifications").first<any>())?.count),
    1,
  );
});

test("scheduled employee batches rotate through all eligible employees", async () => {
  const { DB, d1 } = createTestDb();
  for (let index = 1; index <= 26; index += 1) {
    const id = `employee-${String(index).padStart(3, "0")}`;
    d1.exec(
      `INSERT INTO employees(
        id,job_number,name,status,work_start_time,work_end_time
      ) VALUES(
        '${id}','${String(2000 + index)}','موظف اختبار ${index}',
        'active','09:00','17:00'
      )`,
    );
  }

  const first = await getEmployeeShiftBatch({ DB: DB as any }, "2026-12-18", "2026-12-19");
  const retry = await getEmployeeShiftBatch({ DB: DB as any }, "2026-12-18", "2026-12-19");
  assert.deepEqual(retry.map((employee) => employee.id), first.map((employee) => employee.id));

  await saveEmployeeShiftCursor({ DB: DB as any }, first);
  const second = await getEmployeeShiftBatch({ DB: DB as any }, "2026-12-18", "2026-12-19");
  await saveEmployeeShiftCursor({ DB: DB as any }, second);
  const wrapped = await getEmployeeShiftBatch({ DB: DB as any }, "2026-12-18", "2026-12-19");

  assert.equal(first.length, 15);
  assert.deepEqual(
    first.map((employee) => employee.id),
    Array.from({ length: 15 }, (_, index) =>
      `employee-${String(index + 1).padStart(3, "0")}`,
    ),
  );
  assert.deepEqual(
    second.map((employee) => employee.id),
    Array.from({ length: 11 }, (_, index) =>
      `employee-${String(index + 16).padStart(3, "0")}`,
    ),
  );
  assert.equal(wrapped.length, 15);
  assert.equal(wrapped[0].id, "employee-001");
});

test("concurrent shift notification runs are serialized by an atomic D1 lease", async () => {
  const { DB } = createTestDb();
  const db = DB as any;
  const originalPrepare = db.prepare.bind(db);
  let employeeBatchQueries = 0;
  db.prepare = (sql: string) => {
    if (/FROM employees e/i.test(sql)) employeeBatchQueries += 1;
    return originalPrepare(sql);
  };

  const now = new Date("2026-12-18T09:00:00.000Z");
  const results = await Promise.all([
    runShiftNotifications({ DB: db }, now),
    runShiftNotifications({ DB: db }, now),
  ]);

  assert.deepEqual(results, [0, 0]);
  assert.equal(employeeBatchQueries, 1);
  const lease = await originalPrepare(
    "SELECT value FROM settings WHERE key=?",
  ).bind("notification_automation.shift_lease").first<any>();
  assert.equal(JSON.parse(lease.value).expiresAt, 0);
});

test("a failed shift batch releases its lease so the next cron tick can resume", async () => {
  const { DB } = createTestDb();
  const db = DB as any;
  const originalPrepare = db.prepare.bind(db);
  let failBatchQuery = true;
  db.prepare = (sql: string) => {
    if (failBatchQuery && /FROM employees e/i.test(sql)) {
      failBatchQuery = false;
      throw new Error("synthetic D1 batch failure");
    }
    return originalPrepare(sql);
  };

  const now = new Date("2026-12-18T09:00:00.000Z");
  await assert.rejects(
    runShiftNotifications({ DB: db }, now),
    /synthetic D1 batch failure/,
  );
  const lease = await originalPrepare(
    "SELECT value FROM settings WHERE key=?",
  ).bind("notification_automation.shift_lease").first<any>();
  assert.equal(JSON.parse(lease.value).expiresAt, 0);

  assert.equal(await runShiftNotifications({ DB: db }, now), 0);
});

test("notification automation errors preserve safe diagnostic fields", () => {
  const error = Object.assign(new Error("D1_ERROR: temporary failure"), {
    code: "D1_ERROR",
    cause: Object.assign(new Error("upstream unavailable"), {
      code: "UPSTREAM_UNAVAILABLE",
    }),
  });

  const details = notificationAutomationErrorDetails(error);
  assert.equal(details.name, "Error");
  assert.equal(details.message, "D1_ERROR: temporary failure");
  assert.equal(details.code, "D1_ERROR");
  assert.equal("stack" in details, false);
  assert.deepEqual(details.cause, {
    name: "Error",
    message: "upstream unavailable",
    code: "UPSTREAM_UNAVAILABLE",
  });
});

test("notification automation errors handle non-Error values safely", () => {
  assert.deepEqual(
    notificationAutomationErrorDetails({
      name: "D1Failure",
      message: "database unavailable",
      code: 1101,
    }),
    {
      name: "D1Failure",
      message: "database unavailable",
      code: "1101",
    },
  );
});

test("late roster recipient and snapshot queries use indexed month bounds and support more than 100 specialties", async () => {
  const { DB, d1 } = createTestDb();
  const specialties = Array.from(
    { length: 101 },
    (_, index) => `تخصص-${index + 1}`,
  );
  const values = specialties.map((specialty) => {
    const id = `2026-12-02:${specialty}:employee-1`;
    return `('${id}','2026-12-02','${specialty}','employee-1','مناوب','0501234567','',0,'2026-12-01T00:00:00Z','owner-1','2026-12-01T00:00:00Z')`;
  });
  d1.exec(`
    INSERT INTO daily_roster_assignments(
      id,roster_date,specialty,employee_id,position,phone,notes,
      sort_order,created_at,created_by,updated_at
    ) VALUES ${values.join(",")}
  `);

  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const db = DB as any;
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql: string) => {
    const statement = originalPrepare(sql);
    if (!/FROM daily_roster_assignments/i.test(sql)) return statement;
    return {
      bind: (...params: unknown[]) => {
        queries.push({ sql, params });
        return statement.bind(...params);
      },
    };
  };

  const employeeIds = await dailyRosterEmployeeIds(db, "2026-12", specialties);
  const snapshot = await dailyRosterSnapshot(db, "2026-12", specialties);

  assert.deepEqual(employeeIds, ["employee-1"]);
  assert.equal(snapshot.count, 101);
  assert.match(snapshot.hash, /^[a-f0-9]{64}$/);
  assert.equal(queries.length, 2);

  for (const query of queries) {
    assert.match(query.sql, /roster_date>=\? AND roster_date<\?/);
    assert.doesNotMatch(query.sql, /substr\(roster_date/i);
    assert.match(query.sql, /json_each\(\?\)/);
    assert.equal(query.params[0], "2026-12-01");
    assert.equal(query.params[1], "2027-01-01");
    assert.equal(query.params.length, 3);
    assert.equal(JSON.parse(String(query.params[2])).length, 101);
  }
});
