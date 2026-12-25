import { DIAGNOSTIC_CODES } from "./diagnostics";
import { enqueueNotification } from "./notification-outbox";

type DiagnosticActor = { id: string; role: string; organizationId?: string | null };
type DiagnosticEnv = { DB: D1Database };
const allowedRoles = new Set(["owner", "manager", "supervisor", "staff"]);
const requestIdPattern = /^req_[a-zA-Z0-9_-]{8,64}$/;
const codePattern = /^[A-Z0-9_.:-]{1,80}$/;
const requestRate = new Map<string, { start: number; count: number }>();

function boundedText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
const STATIC_ROUTE_SEGMENTS = new Set(["api","manager","employee","employees","hr-reports","reports","attendance","requests","dashboard","settings","login","workforce","audit","daily-roster","notifications","health","leave","leaves","profile","time-clock","system"]);
function safeRoute(value: unknown): string {
  const raw = boundedText(value, 500);
  if (!raw) return "/";
  try {
    const segments = new URL(raw, "https://hadir.invalid").pathname.split("/").filter(Boolean).slice(0, 8);
    return "/" + segments.map((segment) =>
      STATIC_ROUTE_SEGMENTS.has(segment.toLowerCase()) ? segment.toLowerCase() : ":id"
    ).join("/");
  } catch {
    return "/";
  }
}
function safeOperation(value: unknown): string {
  const raw = boundedText(value, 180);
  const match = /^([A-Z]{3,8})\s+(.+)$/.exec(raw);
  return match ? `${match[1]} ${safeRoute(match[2])}` : raw.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 80);
}
async function fingerprint(parts: string[]): Promise<string> {
  const bytes = new TextEncoder().encode(parts.join("|"));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function recipientIds(db: D1Database, actor: DiagnosticActor): Promise<string[]> {
  if (actor.role === "owner") {
    const rows = await db.prepare(
      "SELECT id FROM admin_accounts WHERE active=1 AND role IN ('owner','manager') ORDER BY CASE role WHEN 'owner' THEN 0 ELSE 1 END LIMIT 50",
    ).all<{ id: string }>();
    return (rows.results || []).map((row) => row.id);
  }
  let organizationId = boundedText(actor.organizationId, 120);
  if (!organizationId && actor.role === "staff") {
    const employee = await db.prepare(
      "SELECT organization_id AS organizationId FROM employees WHERE id=? AND status='active' LIMIT 1",
    ).bind(actor.id).first<{ organizationId: string | null }>();
    organizationId = boundedText(employee?.organizationId, 120);
  }
  if (!organizationId) {
    const admin = await db.prepare(
      "SELECT organization_id AS organizationId FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
    ).bind(actor.id).first<{ organizationId: string | null }>();
    organizationId = boundedText(admin?.organizationId, 120);
  }
  if (!organizationId) return [];
  const rows = await db.prepare(
    "SELECT id FROM admin_accounts WHERE active=1 AND role IN ('owner','manager') AND organization_id=? ORDER BY CASE role WHEN 'owner' THEN 0 ELSE 1 END LIMIT 50",
  ).bind(organizationId).all<{ id: string }>();
  return (rows.results || []).map((row) => row.id);
}

export async function handleDiagnosticEvents(
  req: Request,
  env: DiagnosticEnv,
  actor: DiagnosticActor | null,
  origin = "*",
): Promise<Response | null> {
  const url = new URL(req.url);
  if (url.pathname.replace(/\/$/, "") !== "/api/diagnostics/events") return null;
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": origin, "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type, authorization, x-device-id", "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS", "vary": "Origin" },
  });
  if (!actor || !allowedRoles.has(actor.role)) return json({ error: "غير مصرح" }, 401);
  if (req.method === "GET") {
    if (!["owner", "manager", "supervisor"].includes(actor.role)) return json({ error: "غير مصرح" }, 403);
    let organizationId = boundedText(actor.organizationId, 120);
    if (actor.role !== "owner" && !organizationId) {
      const row = await env.DB.prepare("SELECT organization_id AS organizationId FROM admin_accounts WHERE id=? AND active=1 LIMIT 1")
        .bind(actor.id).first<{ organizationId: string | null }>();
      organizationId = boundedText(row?.organizationId, 120);
    }
    const rows = actor.role === "owner"
      ? await env.DB.prepare("SELECT code,level,phase,operation,route,request_id AS requestId,first_seen AS firstSeen,last_seen AS lastSeen,event_count AS count,status FROM diagnostic_incidents ORDER BY last_seen DESC LIMIT 100").all()
      : organizationId
        ? await env.DB.prepare("SELECT code,level,phase,operation,route,request_id AS requestId,first_seen AS firstSeen,last_seen AS lastSeen,event_count AS count,status FROM diagnostic_incidents WHERE organization_id IN (?, '__global__') ORDER BY last_seen DESC LIMIT 100").bind(organizationId).all()
        : { results: [] };
    return json(rows.results || []);
  }
  if (req.method !== "POST") return json({ error: "طريقة غير مدعومة" }, 405);
  const rateKey = actor.id;
  const rateNow = Date.now();
  const rate = requestRate.get(rateKey);
  if (!rate || rateNow - rate.start >= 60000) {
    requestRate.set(rateKey, { start: rateNow, count: 1 });
  } else if (rate.count >= 30) {
    return json({ error: "تم تجاوز معدل إرسال التشخيص" }, 429);
  } else {
    rate.count += 1;
  }
  if (requestRate.size > 500) {
    for (const [key, value] of requestRate) {
      if (rateNow - value.start >= 60000) requestRate.delete(key);
    }
    while (requestRate.size > 500) {
      const oldestKey = requestRate.keys().next().value;
      if (!oldestKey) break;
      requestRate.delete(oldestKey);
    }
  }

  const declaredLength = Number(req.headers.get("content-length") || 0);
  if (declaredLength > 8192) return json({ error: "حجم الطلب كبير" }, 413);
  const raw = await req.text();
  if (raw.length > 8192) return json({ error: "حجم الطلب كبير" }, 413);
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw) as Record<string, unknown>;
    if (!body || Array.isArray(body) || typeof body !== "object") return json({ error: "بيانات غير صالحة" }, 400);
  } catch {
    return json({ error: "JSON غير صالح" }, 400);
  }
  const code = boundedText(body.code, 80);
  if (!codePattern.test(code) || !Object.prototype.hasOwnProperty.call(DIAGNOSTIC_CODES, code)) return json({ error: "رمز التشخيص غير معتمد" }, 400);
  const definition = DIAGNOSTIC_CODES[code as keyof typeof DIAGNOSTIC_CODES];
  const phase = boundedText(body.phase, 80).replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 80) || "frontend";
  const operation = safeOperation(body.operation) || "unknown";
  const route = safeRoute(body.route);
  const requestId = boundedText(body.requestId, 80);
  const safeRequestId = requestIdPattern.test(requestId) ? requestId : null;
  const now = new Date().toISOString();
  const org = actor.role === "owner" ? "__global__" : await (async () => {
    const recipients = await recipientIds(env.DB, actor);
    if (!recipients.length) return "";
    if (actor.role === "staff") {
      const row = await env.DB.prepare("SELECT organization_id AS organizationId FROM employees WHERE id=? LIMIT 1")
        .bind(actor.id).first<{ organizationId: string | null }>();
      return boundedText(row?.organizationId, 120);
    }
    const row = await env.DB.prepare("SELECT organization_id AS organizationId FROM admin_accounts WHERE id=? LIMIT 1")
      .bind(actor.id).first<{ organizationId: string | null }>();
    return boundedText(row?.organizationId, 120);
  })();
  if (!org) return json({ error: "تعذر تحديد نطاق المؤسسة" }, 403);
  const key = await fingerprint([org, code, phase, operation, route]);
  await env.DB.prepare(
    `INSERT INTO diagnostic_incidents
      (fingerprint,organization_id,code,level,service,phase,operation,route,request_id,first_seen,last_seen,event_count,status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,1,'open')
     ON CONFLICT(fingerprint) DO UPDATE SET
       last_seen=excluded.last_seen,event_count=diagnostic_incidents.event_count+1,
       request_id=COALESCE(excluded.request_id,diagnostic_incidents.request_id)`,
  ).bind(key, org, code, definition.level, "frontend", phase, operation, route, safeRequestId, now, now).run();

  if (definition.level === "error") {
    const recipients = await recipientIds(env.DB, actor);
    const title = "تنبيه صحة النظام";
    const message = `تم رصد حادث تقني (${code}) في ${route}. افتح مركز التشخيص لمراجعة التفاصيل.`;
    for (const recipientId of recipients) {
      await enqueueNotification(
        env.DB,
        recipientId,
        { title, body: message, url: "/manager/audit", tag: `hadir-diagnostic-${key}`, type: "error" },
        `diagnostic-incident:${key}`,
        "error",
      );
    }
  }
  return json({ ok: true, accepted: true }, 202);
}
