import assert from "node:assert/strict";
import test from "node:test";
import { createTestDb } from "./d1";
import {
  notificationAutomationErrorDetails,
  runAttendanceNotifications,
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
  assert.match(details.stack || "", /notification-automation.test.ts/);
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
