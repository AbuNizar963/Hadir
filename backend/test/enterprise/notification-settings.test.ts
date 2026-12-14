import assert from "node:assert/strict";
import test from "node:test";
import { createTestDb } from "./d1";
import {
  enqueueNotificationOnce,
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
    "INSERT INTO push_subscriptions(id,user_id,endpoint,p256dh,auth,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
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
