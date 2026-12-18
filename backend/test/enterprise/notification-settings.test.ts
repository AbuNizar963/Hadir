import assert from "node:assert/strict";
import test from "node:test";
import { createTestDb } from "./d1";
import {
  enqueueNotificationOnce,
  getNotificationRecipients,
  getNotificationRule,
  handleNotificationSettingsApi,
} from "../../src/notification-settings-api";

const owner = { id: "owner-1", role: "owner", name: "Owner" };
const manager = { id: "manager-1", role: "manager", name: "Manager" };
const origin = "https://hadir.test";

function request(method = "GET", body?: unknown) {
  return new Request("https://hadir.test/api/notification-settings", {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("notification settings are owner-only and return all seven seeded event rules", async () => {
  const { DB } = createTestDb();
  const forbidden = await handleNotificationSettingsApi(
    request(),
    { DB: DB as any },
    manager,
    origin,
  );
  assert.equal(forbidden?.status, 403);

  const response = await handleNotificationSettingsApi(
    request(),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(response?.status, 200);
  const payload = (await response!.json()) as any;
  assert.equal(payload.rules.length, 7);
  assert.ok(payload.rules.every((rule: any) => rule.enabled));
  assert.ok(payload.rules.some((rule: any) => rule.eventKey === "shift_reminder"));
});

test("notification preference updates are validated and audited", async () => {
  const { DB } = createTestDb();
  const initial = await handleNotificationSettingsApi(
    request(),
    { DB: DB as any },
    owner,
    origin,
  );
  const payload = (await initial!.json()) as any;
  const rules = payload.rules.map((rule: any) =>
    rule.eventKey === "shift_reminder"
      ? { ...rule, leadMinutes: 45, recipients: ["employee"] }
      : rule,
  );
  const saved = await handleNotificationSettingsApi(
    request("PUT", { rules }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(saved?.status, 200);
  const stored = await getNotificationRule(DB as any, "shift_reminder");
  assert.equal(stored?.leadMinutes, 45);
  assert.deepEqual(stored?.recipients, ["employee"]);
  const audit = await DB.prepare(
    "SELECT setting_key,actor_id,actor_role FROM settings_audit_log WHERE setting_key='notifications.shift_reminder' ORDER BY changed_at DESC LIMIT 1",
  ).first<any>();
  assert.equal(audit?.actor_id, owner.id);
  assert.equal(audit?.actor_role, "owner");

  const invalid = await handleNotificationSettingsApi(
    request("PUT", {
      rules: rules.map((rule: any) =>
        rule.eventKey === "shift_reminder" ? { ...rule, leadMinutes: 5000 } : rule,
      ),
    }),
    { DB: DB as any },
    owner,
    origin,
  );
  assert.equal(invalid?.status, 400);
});

test("one event creates one in-app notification and one push row per recipient", async () => {
  const { DB } = createTestDb();
  const now = new Date().toISOString();
  await DB.prepare(
    "INSERT INTO push_subscriptions(id,user_id,endpoint,p256dh,auth,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "sub-1",
    "employee-1",
    "https://push.example.test/sub-1",
    "p256dh",
    "auth",
    now,
    now,
  ).run();

  const rule = await getNotificationRule(DB as any, "shift_reminder");
  assert.ok(rule);
  const input = {
    eventKey: "shift_reminder" as const,
    dedupeKey: "shift-reminder:employee-1:assignment-1:2026-12-15",
    recipientId: "employee-1",
    recipientRole: "employee" as const,
    rule,
    payload: {
      title: "تذكير بموعد الدوام",
      body: "يبدأ دوامك بعد قليل.",
      url: "/employee/attendance",
      type: "shift-reminder",
    },
  };
  assert.equal(await enqueueNotificationOnce(DB as any, input), true);
  assert.equal(await enqueueNotificationOnce(DB as any, input), false);

  const notifications = await DB.prepare(
    "SELECT COUNT(*) AS count FROM notifications WHERE recipient_id='employee-1'",
  ).first<any>();
  const outbox = await DB.prepare(
    "SELECT COUNT(*) AS count FROM notification_outbox WHERE subscription_id='sub-1'",
  ).first<any>();
  assert.equal(Number(notifications?.count), 1);
  assert.equal(Number(outbox?.count), 1);
});

test(
  "notification recipients use one scoped query and preserve owner and administrator access rules",
  async () => {
    const { DB } = createTestDb();
    const now = new Date().toISOString();

    await DB.prepare(
      "INSERT INTO employees(id,job_number,name,organization_id,branch_id,department_id) VALUES(?,?,?,?,?,?)",
    )
      .bind("employee-1", "1001", "Employee", "org-1", "branch-1", "dept-1")
      .run();

    const administrators = [
      ["owner-1", "owner", null, null, null],
      ["manager-match", "manager", "org-1", "branch-1", null],
      ["manager-empty-scope", "manager", "org-1", "", ""],
      ["manager-other-org", "manager", "org-2", null, null],
      [
        "supervisor-other-department",
        "supervisor",
        "org-1",
        "branch-1",
        "dept-2",
      ],
      ["supervisor-unscoped", "supervisor", null, null, null],
    ] as const;

    for (const [id, role, organizationId, branchId, departmentId] of administrators) {
      await DB.prepare(
        `INSERT INTO admin_accounts(
          id,username,password_hash,name,role,active,
          organization_id,branch_id,department_id,created_at
        ) VALUES(?,?,?,?,?,1,?,?,?,?)`,
      )
        .bind(
          id,
          id,
          "test-hash",
          id,
          role,
          organizationId,
          branchId,
          departmentId,
          now,
        )
        .run();
    }

    let preparedStatements = 0;
    const originalPrepare = DB.prepare.bind(DB);
    (DB as any).prepare = (sql: string) => {
      preparedStatements += 1;
      return originalPrepare(sql);
    };

    const recipients = await getNotificationRecipients(
      DB as any,
      "employee-1",
      ["owner", "manager", "supervisor", "employee"],
    );

    assert.deepEqual(recipients, [
      { id: "owner-1", role: "owner" },
      { id: "manager-empty-scope", role: "manager" },
      { id: "manager-match", role: "manager" },
    ]);
    assert.equal(preparedStatements, 1);

    preparedStatements = 0;
    const missingEmployeeRecipients = await getNotificationRecipients(
      DB as any,
      "missing-employee",
      ["owner", "manager", "supervisor"],
    );
    assert.deepEqual(missingEmployeeRecipients, [
      { id: "owner-1", role: "owner" },
    ]);
    assert.equal(preparedStatements, 1);
  },
);
