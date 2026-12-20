import { enqueueNotification } from "./notification-outbox";
import { requestWithBodyLimit } from "./request-body-limit.js";

type Env = {
  DB: D1Database;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
};
const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const REBIND_WINDOW_MS = 15 * 60 * 1000;
const REBIND_LOCK_MS = 15 * 60 * 1000;
const REBIND_MAX_FAILURES = 5;

async function rebindSubjectHash(request: Request, jobNumber: string) {
  const address = (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",", 1)[0] ||
    "unknown"
  ).trim();
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${jobNumber.toLowerCase()}|${address}`),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function reserveRebindAttempt(env: Env, subjectHash: string) {
  const current = Date.now();
  const timestamp = now();
  const reservation = await env.DB.prepare(
    `INSERT INTO device_rebind_rate_limits(
       subject_hash,window_started_at,failed_attempts,locked_until,updated_at
     ) VALUES(?,?,1,NULL,?)
     ON CONFLICT(subject_hash) DO UPDATE SET
       window_started_at=CASE
         WHEN excluded.window_started_at-device_rebind_rate_limits.window_started_at>=?
         THEN excluded.window_started_at
         ELSE device_rebind_rate_limits.window_started_at
       END,
       failed_attempts=CASE
         WHEN excluded.window_started_at-device_rebind_rate_limits.window_started_at>=?
         THEN 1
         ELSE device_rebind_rate_limits.failed_attempts+1
       END,
       locked_until=CASE
         WHEN (CASE
           WHEN excluded.window_started_at-device_rebind_rate_limits.window_started_at>=?
           THEN 1
           ELSE device_rebind_rate_limits.failed_attempts+1
         END)>?
         THEN excluded.window_started_at+?
         ELSE NULL
       END,
       updated_at=excluded.updated_at
     WHERE COALESCE(device_rebind_rate_limits.locked_until,0)<=?
     RETURNING failed_attempts AS failedAttempts, locked_until AS lockedUntil`,
  )
    .bind(
      subjectHash,
      current,
      timestamp,
      REBIND_WINDOW_MS,
      REBIND_WINDOW_MS,
      REBIND_WINDOW_MS,
      REBIND_MAX_FAILURES,
      REBIND_LOCK_MS,
      current,
    )
    .first<{ failedAttempts: number; lockedUntil: number | null }>();

  if (!reservation) {
    const locked = await env.DB.prepare(
      "SELECT locked_until AS lockedUntil FROM device_rebind_rate_limits WHERE subject_hash=? LIMIT 1",
    )
      .bind(subjectHash)
      .first<{ lockedUntil: number | null }>();
    const lockedUntil = Number(locked?.lockedUntil || current + REBIND_LOCK_MS);
    return {
      allowed: false,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((lockedUntil - current) / 1000),
      ),
    };
  }

  const lockedUntil = Number(reservation.lockedUntil || 0);
  if (Number(reservation.failedAttempts) > REBIND_MAX_FAILURES) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((lockedUntil - current) / 1000),
      ),
    };
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

async function clearRebindFailures(env: Env, subjectHash: string) {
  await env.DB.prepare(
    "DELETE FROM device_rebind_rate_limits WHERE subject_hash=?",
  )
    .bind(subjectHash)
    .run();
}
const json = (data: unknown, status = 200, origin = "*") =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...(origin ? { "access-control-allow-origin": origin } : {}),
      "access-control-allow-credentials": "true",
      "cache-control": "no-store",
    },
  });
const b64 = (data: ArrayBuffer | Uint8Array) => {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};
const ub64 = (v: string) => {
  const p =
    v.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((v.length + 3) % 4);
  const s = atob(p);
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
async function verifyPassword(password: string, stored: string) {
  try {
    const [k, it, salt, hash] = String(stored || "").split("$");
    if (k !== "pbkdf2" || Number(it) !== 100000 || !salt || !hash) return false;
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: ub64(salt), iterations: 100000, hash: "SHA-256" },
      key,
      256,
    );
    return b64(bits) === hash;
  } catch {
    return false;
  }
}
async function notify(
  env: Env,
  recipientId: string,
  title: string,
  body: string,
  eventKey: string,
  type = "warning",
) {
  await enqueueNotification(
    env.DB,
    recipientId,
    {
      title,
      body,
      url: "/manager/requests",
      type,
      tag: "hadir-device-rebind",
    },
    eventKey,
    type,
  );
}

export async function listDeviceRebindNotificationRecipients(
  db: D1Database,
  employeeId: string,
): Promise<string[]> {
  const result = await db
    .prepare(
      `SELECT a.id
         FROM admin_accounts a
        WHERE a.active=1
          AND a.role IN ('owner','manager','supervisor')
          AND (
            a.role='owner' OR EXISTS (
              SELECT 1
                FROM employees e
               WHERE e.id=?
                 AND e.organization_id=a.organization_id
                 AND (a.branch_id IS NULL OR a.branch_id=e.branch_id)
                 AND (a.department_id IS NULL OR a.department_id=e.department_id)
            )
          )
        ORDER BY CASE a.role
          WHEN 'owner' THEN 0
          WHEN 'manager' THEN 1
          ELSE 2
        END, a.id`,
    )
    .bind(employeeId)
    .all<{ id: string }>();

  return (result.results || []).map((row) => String(row.id));
}

export async function handleDeviceRebind(
  request: Request,
  env: Env,
  origin: string,
) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/workforce/live" || request.method !== "POST")
    return null;
  const boundedRequest = await requestWithBodyLimit(request.clone(), 16 * 1024);
  if (!boundedRequest)
    return json(
      { error: "حجم طلب إعادة ربط الجهاز يتجاوز الحد المسموح" },
      413,
      origin,
    );
  const body = (await boundedRequest.json().catch(() => ({}))) as any;
  if (String(body.action || "") !== "device-rebind-request") return null;
  const job = String(body.jobNumber || "").trim(),
    password = String(body.password || "");
  if (!job || !password)
    return json({ error: "الرقم الوظيفي ورمز الدخول مطلوبان" }, 400, origin);

  const incomingDeviceId = String(body.deviceId || "").trim();
  if (incomingDeviceId.length < 8 || incomingDeviceId.length > 200)
    return json({ error: "تعذر التحقق من هوية الهاتف الجديد. أعد المحاولة." }, 400, origin);

  const subjectHash = await rebindSubjectHash(request, job);
  const rate = await reserveRebindAttempt(env, subjectHash);
  if (!rate.allowed)
    return new Response(
      JSON.stringify({
        error: "تم تجاوز محاولات التحقق لطلب تغيير الجهاز. حاول لاحقًا.",
        retryAfterSeconds: rate.retryAfterSeconds,
      }),
      {
        status: 429,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "retry-after": String(rate.retryAfterSeconds),
          ...(origin ? { "access-control-allow-origin": origin } : {}),
          "access-control-allow-credentials": "true",
        },
      },
    );

  const employee = await env.DB.prepare(
    "SELECT id,job_number AS jobNumber,name,pin_hash AS pinHash,device_id AS deviceId FROM employees WHERE job_number=? AND status='active' LIMIT 1",
  )
    .bind(job)
    .first<any>();
  if (!employee || !(await verifyPassword(password, employee.pinHash)))
    return json({ error: "بيانات الموظف غير صحيحة" }, 401, origin);
  await clearRebindFailures(env, subjectHash);
  if (!employee.deviceId)
    return json({ error: "هذا الحساب لا يحتوي على جهاز مرتبط" }, 409, origin);
  if (String(employee.deviceId) === incomingDeviceId)
    return json({ error: "هذا الهاتف هو الجهاز المرتبط بالحساب بالفعل." }, 409, origin);

  const pending = await env.DB.prepare(
    "SELECT id FROM device_rebind_requests WHERE employee_id=? AND status='pending' LIMIT 1",
  )
    .bind(employee.id)
    .first();
  if (pending)
    return json({
      ok: true,
      pending: true,
      message: "يوجد طلب إعادة ربط قيد المراجعة بالفعل",
    });

  const requestId = id();
  const inserted = await env.DB.prepare(
    `INSERT INTO device_rebind_requests(
       id,employee_id,job_number,employee_name,device_label,device_id,reason,status,created_at
     )
     SELECT ?,?,?,?,?,?,?,?,?
     WHERE NOT EXISTS (
       SELECT 1
       FROM device_rebind_requests
       WHERE employee_id=? AND status='pending'
     )`,
  )
    .bind(
      requestId,
      employee.id,
      employee.jobNumber,
      employee.name,
      String(body.deviceLabel || "الهاتف الجديد").slice(0, 120),
      incomingDeviceId,
      String(body.reason || "يريد الموظف إعادة ربط حسابه بهاتف جديد").slice(0, 500),
      "pending",
      now(),
      employee.id,
    )
    .run();
  if (Number(inserted.meta?.changes ?? 0) !== 1)
    return json({
      ok: true,
      pending: true,
      message: "يوجد طلب إعادة ربط قيد المراجعة بالفعل",
    });
  const notificationRecipients =
    await listDeviceRebindNotificationRecipients(env.DB, String(employee.id));
  for (const recipientId of notificationRecipients)
    await notify(
      env,
      recipientId,
      "طلب إعادة ربط هاتف",
      `الموظف ${employee.name} (${employee.jobNumber}) يريد إعادة ربط حسابه بهاتف جديد.`,
      `device-rebind-request:${requestId}`,
    );
  return json(
    {
      ok: true,
      pending: true,
      requestId,
      message:
        "تم إرسال طلب إعادة ربط الهاتف، وسيبقى في إدارة الطلبات حتى تتم مراجعته.",
    },
    201,
    origin,
  );
}
