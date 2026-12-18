import {
  type NotificationPushPayload,
} from "./notification-outbox";

export type NotificationRole = "employee" | "manager" | "supervisor" | "owner";
export type NotificationEventKey =
  | "shift_reminder"
  | "missing_checkout"
  | "employee_absence"
  | "attendance_anomaly"
  | "correction_request"
  | "request_decision"
  | "roster_approval_late";

export type NotificationRule = {
  eventKey: NotificationEventKey;
  enabled: boolean;
  recipients: NotificationRole[];
  leadMinutes: number;
  graceMinutes: number;
  deadlineTime: string;
};

type NotificationDatabase = D1Database;

type Actor = { id: string; role: string; name?: string };

const EVENT_KEYS: NotificationEventKey[] = [
  "shift_reminder",
  "missing_checkout",
  "employee_absence",
  "attendance_anomaly",
  "correction_request",
  "request_decision",
  "roster_approval_late",
];
const ROLES = new Set<NotificationRole>([
  "employee",
  "manager",
  "supervisor",
  "owner",
]);

function parseRecipients(value: unknown): NotificationRole[] {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      parsed = [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return Array.from(
    new Set(
      parsed.filter((role): role is NotificationRole =>
        ROLES.has(String(role) as NotificationRole),
      ),
    ),
  );
}

function toRule(row: any): NotificationRule {
  return {
    eventKey: String(row.event_key) as NotificationEventKey,
    enabled: Number(row.enabled) === 1,
    recipients: parseRecipients(row.recipients_json),
    leadMinutes: Math.min(1440, Math.max(0, Number(row.lead_minutes) || 0)),
    graceMinutes: Math.min(1440, Math.max(0, Number(row.grace_minutes) || 0)),
    deadlineTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(row.deadline_time || ""))
      ? String(row.deadline_time)
      : "18:00",
  };
}

export async function getNotificationRule(
  db: NotificationDatabase,
  eventKey: NotificationEventKey,
): Promise<NotificationRule | null> {
  const row = await db
    .prepare(
      "SELECT event_key,enabled,recipients_json,lead_minutes,grace_minutes,deadline_time FROM notification_preferences WHERE event_key=? LIMIT 1",
    )
    .bind(eventKey)
    .first<any>();
  return row ? toRule(row) : null;
}

export async function isNotificationEnabledForRole(
  db: NotificationDatabase,
  eventKey: NotificationEventKey,
  role: NotificationRole,
): Promise<boolean> {
  const rule = await getNotificationRule(db, eventKey);
  return Boolean(rule?.enabled && rule.recipients.includes(role));
}

export async function getNotificationRecipients(
  db: NotificationDatabase,
  employeeId: string,
  roles: NotificationRole[],
): Promise<Array<{ id: string; role: NotificationRole }>> {
  const allowed = Array.from(
    new Set(
      roles.filter(
        (role): role is Exclude<NotificationRole, "employee"> =>
          role !== "employee",
      ),
    ),
  );
  if (!allowed.length) return [];
  const placeholders = allowed.map(() => "?").join(",");
  type RecipientAdminRole = Exclude<NotificationRole, "employee">;
  let rows: { results?: Array<{ id: string; role: RecipientAdminRole }> };
  try {
    rows = await db
      .prepare(
        `SELECT a.id,a.role
           FROM admin_accounts a
           LEFT JOIN employees e ON e.id=?
          WHERE a.active=1
            AND a.role IN (${placeholders})
            AND (
              a.role='owner'
              OR (
                NULLIF(a.organization_id,'') IS NOT NULL
                AND NULLIF(e.organization_id,'') IS NOT NULL
                AND a.organization_id=e.organization_id
                AND (NULLIF(a.branch_id,'') IS NULL OR a.branch_id=e.branch_id)
                AND (NULLIF(a.department_id,'') IS NULL OR a.department_id=e.department_id)
              )
            )
          ORDER BY CASE a.role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END,a.id`,
      )
      .bind(employeeId, ...allowed)
      .all<{ id: string; role: RecipientAdminRole }>();
  } catch (error) {
    const details =
      error && typeof error === "object"
        ? (error as { name?: unknown; code?: unknown })
        : null;
    const errorName =
      typeof details?.name === "string" && details.name.trim()
        ? details.name.trim().slice(0, 80)
        : "UnknownError";
    const errorCode =
      (typeof details?.code === "string" && details.code.trim()) ||
      (typeof details?.code === "number" && Number.isFinite(details.code)
        ? String(details.code)
        : "");
    console.error(
      "[notification-settings:recipient-query-failed]",
      JSON.stringify({
        name: errorName,
        ...(errorCode ? { code: errorCode.slice(0, 80) } : {}),
      }),
    );
    return [];
  }
  return (rows.results || [])
    .map((row) => ({
      id: String(row.id || "").trim(),
      role: row.role,
    }))
    .filter((recipient) => recipient.id && allowed.includes(recipient.role));
}

/**
 * Atomically deduplicates an event per recipient and persists both the in-app
 * notification and its push outbox rows. A repeated cron tick cannot duplicate
 * the same event for the same recipient.
 */
export async function enqueueNotificationOnce(
  db: NotificationDatabase,
  input: {
    eventKey: NotificationEventKey;
    dedupeKey: string;
    recipientId: string;
    recipientRole: NotificationRole;
    payload: NotificationPushPayload;
    severity?: "info" | "success" | "warning";
    rule?: NotificationRule | null;
  },
): Promise<boolean> {
  const recipientId = String(input.recipientId || "").trim();
  const dedupeKey = String(input.dedupeKey || "").trim();
  const title = String(input.payload.title || "").trim();
  if (!recipientId || !dedupeKey || !title) return false;
  const rule = input.rule === undefined
    ? await getNotificationRule(db, input.eventKey)
    : input.rule;
  if (!rule?.enabled || !rule.recipients.includes(input.recipientRole)) return false;

  const notificationId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const severity = input.severity || "info";
  const type = String(input.payload.type || input.eventKey);
  const payload: NotificationPushPayload = {
    title,
    body: String(input.payload.body || ""),
    url: input.payload.url || "/",
    tag: input.payload.tag || `hadir-${input.eventKey}-${dedupeKey}`,
    type,
  };
  const payloadJson = JSON.stringify(payload);
  const results = await db.batch([
    db
      .prepare(
        "INSERT INTO notification_event_dedup(event_key,recipient_id,notification_id,created_at) VALUES(?,?,?,?) ON CONFLICT(event_key,recipient_id) DO NOTHING",
      )
      .bind(dedupeKey, recipientId, notificationId, createdAt),
    db
      .prepare(
        `INSERT INTO notifications
          (id,recipient_id,user_id,title,body,message,severity,type,created_at)
         SELECT ?,?,?,?,?,?,?,?,? WHERE changes()=1`,
      )
      .bind(
        notificationId,
        recipientId,
        recipientId,
        title,
        payload.body,
        payload.body,
        severity,
        type,
        createdAt,
      ),
    db
      .prepare(
        `INSERT INTO notification_outbox
          (id,notification_id,subscription_id,payload_json,status,attempts,
           available_at,created_at,updated_at)
         SELECT lower(hex(randomblob(16))), ?, id, ?, 'pending', 0, ?, ?, ?
           FROM push_subscriptions
          WHERE user_id=? AND changes()=1`,
      )
      .bind(notificationId, payloadJson, createdAt, createdAt, createdAt, recipientId),
  ]);
  return Number(results[0]?.meta?.changes || 0) === 1;
}

export async function handleNotificationSettingsApi(
  req: Request,
  env: { DB: D1Database },
  actor: Actor | null,
  origin: string,
): Promise<Response | null> {
  const path = new URL(req.url).pathname.replace(/\/$/, "");
  if (path !== "/api/notification-settings") return null;
  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "access-control-allow-origin": origin,
        "access-control-allow-credentials": "true",
        "cache-control": "no-store",
      },
    });
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": origin,
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "content-type, authorization, x-device-id",
        "access-control-allow-methods": "GET,PUT,OPTIONS",
      },
    });
  }
  if (!actor || actor.role !== "owner")
    return json({ error: "إعدادات التنبيهات متاحة لمالك النظام فقط." }, 403);

  if (req.method === "GET") {
    const rows = await env.DB
      .prepare(
        "SELECT event_key,enabled,recipients_json,lead_minutes,grace_minutes,deadline_time FROM notification_preferences ORDER BY event_key",
      )
      .all<any>();
    return json({
      rules: (rows.results || []).map(toRule),
      events: EVENT_KEYS,
    });
  }
  if (req.method !== "PUT") return json({ error: "طريقة الطلب غير مدعومة." }, 405);

  const body = (await req.json().catch(() => ({}))) as {
    rules?: Array<{
      eventKey?: unknown;
      enabled?: unknown;
      recipients?: unknown;
      leadMinutes?: unknown;
      graceMinutes?: unknown;
      deadlineTime?: unknown;
    }>;
  };
  if (!Array.isArray(body.rules) || body.rules.length !== EVENT_KEYS.length)
    return json({ error: "يجب إرسال إعدادات الأحداث السبعة كاملة." }, 400);

  const submitted = new Map<string, NotificationRule>();
  for (const raw of body.rules) {
    const eventKey = String(raw.eventKey || "") as NotificationEventKey;
    if (!EVENT_KEYS.includes(eventKey) || submitted.has(eventKey))
      return json({ error: "يوجد حدث مكرر أو غير معروف." }, 400);
    if (typeof raw.enabled !== "boolean")
      return json({ error: "حالة تشغيل أحد التنبيهات غير صحيحة." }, 400);
    const recipients = parseRecipients(raw.recipients);
    const leadMinutes = Number(raw.leadMinutes);
    const graceMinutes = Number(raw.graceMinutes);
    const deadlineTime = String(raw.deadlineTime || "18:00");
    if (
      !Number.isInteger(leadMinutes) ||
      leadMinutes < 0 ||
      leadMinutes > 1440 ||
      !Number.isInteger(graceMinutes) ||
      graceMinutes < 0 ||
      graceMinutes > 1440 ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(deadlineTime)
    )
      return json({ error: "قيم التوقيت أو مهلة السماح غير صالحة." }, 400);
    submitted.set(eventKey, {
      eventKey,
      enabled: raw.enabled,
      recipients,
      leadMinutes,
      graceMinutes,
      deadlineTime,
    });
  }
  if (submitted.size !== EVENT_KEYS.length)
    return json({ error: "إعدادات بعض الأحداث مفقودة." }, 400);

  const existing = await env.DB
    .prepare(
      "SELECT event_key,enabled,recipients_json,lead_minutes,grace_minutes,deadline_time FROM notification_preferences",
    )
    .all<any>();
  const previous = new Map(
    (existing.results || []).map((row) => [String(row.event_key), toRule(row)]),
  );
  const changedAt = new Date().toISOString();
  const statements: any[] = [];
  for (const eventKey of EVENT_KEYS) {
    const rule = submitted.get(eventKey)!;
    const nextJson = JSON.stringify(rule);
    const previousJson = previous.has(eventKey)
      ? JSON.stringify(previous.get(eventKey))
      : null;
    statements.push(
      env.DB
        .prepare(
          `INSERT INTO notification_preferences
            (event_key,enabled,recipients_json,lead_minutes,grace_minutes,deadline_time,updated_at,updated_by)
           VALUES(?,?,?,?,?,?,?,?)
           ON CONFLICT(event_key) DO UPDATE SET
             enabled=excluded.enabled,
             recipients_json=excluded.recipients_json,
             lead_minutes=excluded.lead_minutes,
             grace_minutes=excluded.grace_minutes,
             deadline_time=excluded.deadline_time,
             updated_at=excluded.updated_at,
             updated_by=excluded.updated_by`,
        )
        .bind(
          eventKey,
          rule.enabled ? 1 : 0,
          JSON.stringify(rule.recipients),
          rule.leadMinutes,
          rule.graceMinutes,
          rule.deadlineTime,
          changedAt,
          actor.id,
        ),
    );
    if (previousJson !== nextJson) {
      statements.push(
        env.DB
          .prepare(
            `INSERT INTO settings_audit_log
              (id,setting_key,previous_value,new_value,actor_id,actor_role,reason,redacted,changed_at)
             VALUES(?,?,?,?,?,?,?,?,?)`,
          )
          .bind(
            crypto.randomUUID(),
            `notifications.${eventKey}`,
            previousJson,
            nextJson,
            actor.id,
            actor.role,
            "تعديل إعدادات التنبيهات والإشعارات",
            0,
            changedAt,
          ),
      );
    }
  }
  await env.DB.batch(statements);
  return json({ ok: true, savedAt: changedAt, rules: Array.from(submitted.values()) });
}
