import { validateEmployeeSchedule } from "./schedule-validation";
import {
  administratorCanAccessEmployee,
  resolveOrganizationAssignment,
} from "./organizational-scope";
import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "./system-timezone";
import { dayKey } from "./enterprise/time";
import { isSessionExpired } from "./session-expiry";
import {
  buildEmployeeTransferHistoryStatements,
  getLifecycleWriteMetadata,
  normalizeEmployeeSpecialties,
  type LifecycleTransferChanges,
} from "./employee-assignment-history";
import {
  clearEmployeeDevice,
  isDeviceAllowedForLogin,
} from "./deviceSecurity";
import {
  employeeStatusFromLifecycle,
  listEmployeeLifecycleEventsForEmployees,
} from "./enterprise/repository";
type Role = "owner" | "manager" | "supervisor" | "staff";
type Actor = { id: string; username: string; name: string; role: Role };
type Env = { DB: D1Database; JWT_SECRET?: string; APP_ORIGIN?: string; APP_TIMEZONE?: string };
const SESSION_COOKIE = "hadir_session";
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;
const SESSION_TOUCH_INTERVAL_SECONDS = 15 * 60;
const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const encoder = new TextEncoder();
const PASSWORD_ITERATIONS = 100000;
function b64(data: ArrayBuffer | Uint8Array) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}
function unb64(value: string) {
  const padded =
    value.replace(/-/g, "+").replace(/_/g, "/") +
    "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}
async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PASSWORD_ITERATIONS, hash: "SHA-256" },
    key,
    256,
  );
  return `pbkdf2$${PASSWORD_ITERATIONS}$${b64(salt)}$${b64(bits)}`;
}
async function verifyPassword(password: string, stored: string) {
  try {
    const [kind, it, saltText, hashText] = String(stored || "").split("$");
    const iterations = Number(it);
    if (
      kind !== "pbkdf2" ||
      iterations !== PASSWORD_ITERATIONS ||
      !saltText ||
      !hashText
    )
      return false;
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: unb64(saltText), iterations, hash: "SHA-256" },
      key,
      256,
    );
    return b64(bits) === hashText;
  } catch {
    return false;
  }
}
async function sign(actor: Actor, secret: string) {
  if (!secret) throw new Error("JWT_SECRET is missing");
  const header = b64(
    encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })),
  );
  const payload = b64(
    encoder.encode(
      JSON.stringify({ ...actor, exp: Math.floor(Date.now() / 1000) + 600 }),
    ),
  );
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${header}.${payload}`),
  );
  return `${header}.${payload}.${b64(signature)}`;
}
function getCookie(req: Request, name: string) {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return "";
}
async function hashSessionToken(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(token));
  return b64(digest);
}
function requestClientAddress(req: Request) {
  return (
    req.headers.get("cf-connecting-ip") ||
    req.headers.get("x-forwarded-for")?.split(",", 1)[0] ||
    "unknown"
  ).trim();
}
async function loginSubjectHash(req: Request, username: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(`${username.toLowerCase()}|${requestClientAddress(req)}`),
  );
  return b64(digest);
}
async function loginRateLimit(env: Env, subjectHash: string) {
  const row = await env.DB.prepare(
    "SELECT failed_attempts,first_failed_at,locked_until FROM login_rate_limits WHERE subject_hash=? LIMIT 1",
  )
    .bind(subjectHash)
    .first<any>();
  if (!row) return { allowed: true, retryAfterSeconds: 0 };
  const current = Date.now();
  const lockedUntil = Date.parse(String(row.locked_until || ""));
  if (Number.isFinite(lockedUntil) && lockedUntil > current) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((lockedUntil - current) / 1000)),
    };
  }
  const firstFailedAt = Date.parse(String(row.first_failed_at || ""));
  if (
    !Number.isFinite(firstFailedAt) ||
    current - firstFailedAt >= LOGIN_WINDOW_MS
  ) {
    await env.DB.prepare("DELETE FROM login_rate_limits WHERE subject_hash=?")
      .bind(subjectHash)
      .run();
  }
  return { allowed: true, retryAfterSeconds: 0 };
}
async function recordLoginFailure(env: Env, subjectHash: string) {
  const current = new Date();
  const currentIso = current.toISOString();
  const row = await env.DB.prepare(
    "SELECT failed_attempts,first_failed_at FROM login_rate_limits WHERE subject_hash=? LIMIT 1",
  )
    .bind(subjectHash)
    .first<any>();
  const firstFailedAt = Date.parse(String(row?.first_failed_at || ""));
  const withinWindow =
    Number.isFinite(firstFailedAt) &&
    current.getTime() - firstFailedAt < LOGIN_WINDOW_MS;
  const failures = withinWindow ? Number(row?.failed_attempts || 0) + 1 : 1;
  const lockedUntil =
    failures >= LOGIN_MAX_FAILURES
      ? new Date(current.getTime() + LOGIN_LOCK_MS).toISOString()
      : null;
  await env.DB.prepare(
    "INSERT INTO login_rate_limits(subject_hash,failed_attempts,first_failed_at,locked_until,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(subject_hash) DO UPDATE SET failed_attempts=excluded.failed_attempts,first_failed_at=excluded.first_failed_at,locked_until=excluded.locked_until,updated_at=excluded.updated_at",
  )
    .bind(
      subjectHash,
      failures,
      withinWindow ? String(row.first_failed_at) : currentIso,
      lockedUntil,
      currentIso,
    )
    .run();
}
async function clearLoginFailures(env: Env, subjectHash: string) {
  await env.DB.prepare("DELETE FROM login_rate_limits WHERE subject_hash=?")
    .bind(subjectHash)
    .run();
}
async function createSession(env: Env, actor: Actor) {
  const token = `hs_${uid().replace(/-/g, "")}_${uid().replace(/-/g, "")}`;
  const tokenHash = await hashSessionToken(token);
  await env.DB.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  )
    .bind(
      uid(),
      actor.id,
      actor.role === "staff" ? "employee" : "admin",
      actor.role,
      tokenHash,
      now(),
      now(),
    )
    .run();
  return token;
}
async function readToken(req: Request, env: Env): Promise<Actor | null> {
  const token =
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
    getCookie(req, SESSION_COOKIE);
  if (!token) return null;
  try {
    const tokenHash = await hashSessionToken(token);
    const session = await env.DB.prepare(
      "SELECT user_id,user_type,role,created_at,last_seen_at,revoked_at FROM auth_sessions WHERE token_hash=? LIMIT 1",
    )
      .bind(tokenHash)
      .first<any>();
    if (session) {
      if (
        session.revoked_at ||
        isSessionExpired(session.created_at, session.last_seen_at)
      ) {
        await env.DB.prepare(
          "UPDATE auth_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL",
        )
          .bind(now(), tokenHash)
          .run()
          .catch(() => undefined);
        return null;
      }
      if (session.user_type === "admin") {
        const row = await env.DB.prepare(
          "SELECT id,username,name,role,active FROM admin_accounts WHERE id=? LIMIT 1",
        )
          .bind(session.user_id)
          .first<any>();
        if (!row || !row.active) return null;
        await env.DB.prepare(
          "UPDATE auth_sessions SET last_seen_at=? WHERE token_hash=? AND revoked_at IS NULL AND (last_seen_at IS NULL OR julianday(last_seen_at) <= julianday('now', '-15 minutes'))",
        )
          .bind(now(), tokenHash)
          .run()
          .catch(() => undefined);
        return {
          id: row.id,
          username: row.username,
          name: row.name,
          role: row.role,
        };
      }
      const row = await env.DB.prepare(
        "SELECT id,job_number AS username,name,status FROM employees WHERE id=? LIMIT 1",
      )
        .bind(session.user_id)
        .first<any>();
      if (!row || row.status !== "active") return null;
      await env.DB.prepare(
        "UPDATE auth_sessions SET last_seen_at=? WHERE token_hash=? AND revoked_at IS NULL AND (last_seen_at IS NULL OR julianday(last_seen_at) <= julianday('now', '-15 minutes'))",
      )
        .bind(now(), tokenHash)
        .run()
        .catch(() => undefined);
      return {
        id: row.id,
        username: row.username,
        name: row.name,
        role: "staff",
      };
    }
    if (!env.JWT_SECRET) return null;
    const [header, payload, signature] = token.split(".");
    if (!header || !payload || !signature) return null;
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(env.JWT_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    if (
      !(await crypto.subtle.verify(
        "HMAC",
        key,
        unb64(signature),
        encoder.encode(`${header}.${payload}`),
      ))
    )
      return null;
    const actor = JSON.parse(
      new TextDecoder().decode(unb64(payload)),
    ) as Actor & { exp?: number };
    if (
      !actor.exp ||
      actor.exp < Math.floor(Date.now() / 1000) ||
      actor.id !== "bootstrap"
    )
      return null;
    const owner = await env.DB.prepare(
      "SELECT id FROM admin_accounts WHERE role='owner' LIMIT 1",
    ).first();
    if (owner) return null;
    return {
      id: actor.id,
      username: actor.username,
      name: actor.name,
      role: actor.role,
    };
  } catch {
    return null;
  }
}
const cors = (origin: string) => ({
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": origin,
  "access-control-allow-headers": "content-type, authorization, x-device-id",
  "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
  "access-control-max-age": "86400",
});
const json = (data: unknown, status = 200, origin = "*") =>
  new Response(JSON.stringify(data), { status, headers: cors(origin) });
const body = async (req: Request) =>
  (await req.json().catch(() => ({}))) as Record<string, any>;
const isAdmin = (role: Role) =>
  ["owner", "manager", "supervisor"].includes(role);
const canWrite = (role: Role) => ["owner", "manager"].includes(role);
const isOwner = (role: Role) => role === "owner";
let schemaReady: Promise<void> | null = null;
async function ensureSchema(env: Env) {
  if (!schemaReady) {
    schemaReady = env.DB.batch([
      env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS admin_accounts(id TEXT PRIMARY KEY,username TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('owner','manager','supervisor')),active INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL)",
      ),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS employees (
          id TEXT PRIMARY KEY,
          job_number TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          pin_hash TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          device_id TEXT,
          device_label TEXT,
          created_at TEXT NOT NULL,
          schedule_type TEXT NOT NULL DEFAULT 'ADMIN',
          rotation_start_date TEXT,
          work_start_time TEXT,
          work_end_time TEXT,
          grace_period_minutes INTEGER NOT NULL DEFAULT 10,
          role TEXT NOT NULL DEFAULT 'staff',
          job_role TEXT,
          location_id TEXT,
          rotation_days_on INTEGER,
          rotation_days_off INTEGER,
          specialties_json TEXT NOT NULL DEFAULT '[]',
          work_days_json TEXT NOT NULL DEFAULT '[]',
          avatar TEXT
        )`,
      ),
      env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS locations(id TEXT PRIMARY KEY,name TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,radius_meters REAL NOT NULL)",
      ),
      env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS attendance(id TEXT PRIMARY KEY,employee_id TEXT NOT NULL,job_number TEXT NOT NULL,employee_name TEXT NOT NULL,type TEXT NOT NULL,timestamp TEXT NOT NULL,lat REAL NOT NULL,lng REAL NOT NULL,distance_meters REAL NOT NULL,device_id TEXT NOT NULL,ip TEXT NOT NULL,qr_code TEXT NOT NULL,location_id TEXT)",
      ),
      env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY,employee_id TEXT NOT NULL,employee_name TEXT NOT NULL,job_number TEXT NOT NULL,type TEXT NOT NULL,reason TEXT,status TEXT NOT NULL DEFAULT 'pending',created_at TEXT NOT NULL)",
      ),
      env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY,employee_id TEXT,job_number TEXT NOT NULL,actor_name TEXT NOT NULL,action TEXT NOT NULL,result TEXT NOT NULL,reason TEXT,timestamp TEXT NOT NULL,device_id TEXT NOT NULL,ip TEXT NOT NULL,lat REAL,lng REAL,distance_meters REAL)",
      ),
      env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)",
      ),
      env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS official_holidays(country_code TEXT NOT NULL,holiday_date TEXT NOT NULL,name TEXT NOT NULL,type TEXT NOT NULL DEFAULT 'public',year INTEGER NOT NULL,source_version TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(country_code,holiday_date))",
      ),
      env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS idx_official_holidays_year ON official_holidays(country_code,year,holiday_date)",
      ),
      env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS holiday_countries(code TEXT PRIMARY KEY,name TEXT NOT NULL,name_en TEXT NOT NULL,source_version TEXT NOT NULL,updated_at TEXT NOT NULL)",
      ),
      env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS auth_sessions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,user_type TEXT NOT NULL CHECK(user_type IN ('admin','employee')),role TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,last_seen_at TEXT NOT NULL,revoked_at TEXT)",
      ),
      env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS escape_events(id TEXT PRIMARY KEY,employee_id TEXT NOT NULL,job_number TEXT NOT NULL,employee_name TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('escaped','returned')),timestamp TEXT NOT NULL,reason TEXT,actor_id TEXT,actor_name TEXT,lat REAL,lng REAL,created_at TEXT NOT NULL)",
      ),
      env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id,user_type)",
      ),
      env.DB.prepare(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_single_owner ON admin_accounts(role) WHERE role='owner'",
      ),
      env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS idx_attendance_employee_time ON attendance(employee_id,timestamp DESC)",
      ),
      env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS idx_attendance_time ON attendance(timestamp DESC)",
      ),
      env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS idx_audit_time ON audit(timestamp DESC)",
      ),
      env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status)",
      ),
      env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS idx_escape_employee_time ON escape_events(employee_id,timestamp DESC)",
      ),
      env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS idx_escape_time ON escape_events(timestamp DESC)",
      ),
    ])
      .then(() => undefined)
      .catch((error) => {
        schemaReady = null;
        throw error;
      });
  }
  await schemaReady;
}
async function ownerExists(env: Env) {
  const row = await env.DB.prepare(
    "SELECT 1 AS ok FROM admin_accounts WHERE role='owner' LIMIT 1",
  ).first<{ ok: number }>();
  return Boolean(row);
}
function arr(value: unknown) {
  try {
    return JSON.parse(String(value || "[]"));
  } catch {
    return [];
  }
}
async function employeesOutWithLifecycle(env: Env, rows: any[]) {
  // Employee records keep the stable location_id only. Resolve the current
  // location name from the authoritative locations table on every directory
  // read so a rename is reflected for every linked employee without stale
  // denormalized names or a data migration.
  const locationRows = await env.DB.prepare(
    "SELECT id,name FROM locations",
  ).all<{ id: string; name: string }>();
  const locationNames = new Map(
    (locationRows.results || []).map((location) => [
      String(location.id),
      String(location.name || ""),
    ]),
  );
  const rowsWithLocationNames = rows.map((row) => ({
    ...row,
    location_name: row.location_id
      ? locationNames.get(String(row.location_id)) || null
      : null,
  }));

  const table = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='employee_lifecycle_events' LIMIT 1",
  ).first<{ name: string }>();
  if (!table) return rowsWithLocationNames.map((row) => employeeOut(row));
  try {
    const timezone = await getConfiguredSystemTimeZone(
      env.DB,
      env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
    );
    const today = dayKey(new Date(), timezone);
    const timelines = await listEmployeeLifecycleEventsForEmployees(
      env.DB,
      rowsWithLocationNames.map((row) => String(row.id)),
    );
    return rowsWithLocationNames.map((row) => {
      const fallback = row.status === "active"
        ? "active"
        : row.status === "suspended"
          ? "suspended"
          : "terminated";
      const status = employeeStatusFromLifecycle(
        timelines[String(row.id)] || [],
        today,
        fallback,
      );
      return employeeOut({
        ...row,
        status: status === "terminated" ? "inactive" : status,
      });
    });
  } catch (error) {
    console.error("employee-lifecycle-directory-fallback", error);
    return rowsWithLocationNames.map((row) => employeeOut(row));
  }
}

function employeeOut(r: any) {
  return {
    id: r.id,
    profileVersion: String(r.profile_version || ""),
    scheduleVersion: String(r.schedule_version || ""),
    jobNumber: r.job_number,
    name: r.name,
    phone: r.phone || "",
    pinHash: "",
    status: r.status,
    deviceId: r.device_id,
    deviceLabel: r.device_label,
    createdAt: r.created_at,
    scheduleType: r.schedule_type,
    rotationStartDate: r.rotation_start_date,
    avatar: r.avatar || null,
    workStartTime: r.work_start_time,
    workEndTime: r.work_end_time,
    rotationDailyAttendanceEnabled: Boolean(
      r.rotation_daily_attendance_enabled,
    ),
    rotationDailyAttendanceTime: r.rotation_daily_attendance_time || null,
    rotationDailyAttendanceGraceMinutes: Number(
      r.rotation_daily_attendance_grace_minutes ?? 0,
    ),
    gracePeriodMinutes: r.grace_period_minutes,
    role: r.role,
    jobRole: r.job_role || null,
    locationId: r.location_id,
    locationName: r.location_name || null,
    organizationId: r.organization_id || null,
    branchId: r.branch_id || null,
    departmentId: r.department_id || null,
    rotationDaysOn: r.rotation_days_on,
    rotationDaysOff: r.rotation_days_off,
    workDays: arr(r.work_days_json),
    specialties: arr(r.specialties_json),
    isVip: Boolean(r.is_vip),
    autoCheckIn: Boolean(r.auto_check_in),
    autoCheckOut: Boolean(r.auto_check_out),
  };
}
async function audit(
  env: Env,
  req: Request,
  actorName: string,
  action: string,
  result: "success" | "rejected",
  employeeId: string | null = null,
  jobNumber = "",
  reason: string | null = null,
) {
  await env.DB.prepare(
    "INSERT INTO audit(id,employee_id,job_number,actor_name,action,result,reason,timestamp,device_id,ip) VALUES(?,?,?,?,?,?,?,?,?,?)",
  )
    .bind(
      uid(),
      employeeId,
      jobNumber,
      actorName,
      action,
      result,
      reason,
      now(),
      req.headers.get("x-device-id") || "unknown",
      req.headers.get("CF-Connecting-IP") || "unknown",
    )
    .run()
    .catch(() => undefined);
}
export default {
  async fetch(req: Request, env: Env) {
    const origin = env.APP_ORIGIN || "*";
    if (req.method === "OPTIONS")
      return new Response(null, { status: 204, headers: cors(origin) });
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/$/, "") || "/";
    try {
      if (!env.DB)
        return json(
          { ok: false, error: "D1 binding DB غير موجود" },
          503,
          origin,
        );
      await ensureSchema(env);
      if (path === "/" && req.method === "GET")
        return json(
          { ok: true, service: "hadir-api", message: "Hadir API is running" },
          200,
          origin,
        );
      if (path === "/api/health" && req.method === "GET") {
        await env.DB.prepare("SELECT 1 AS ok").first();
        return json(
          {
            ok: true,
            service: "hadir-api",
            database: "D1",
            d1: true,
            ownerInitialized: await ownerExists(env),
            time: now(),
          },
          200,
          origin,
        );
      }
      if (path === "/api/bootstrap" && req.method === "GET") {
        if (await ownerExists(env))
          return json({ bootstrap: false }, 200, origin);
        const token = await sign(
          {
            id: "bootstrap",
            username: "",
            name: "إعداد النظام",
            role: "owner",
          },
          env.JWT_SECRET || "",
        );
        return json({ bootstrap: true, token }, 200, origin);
      }
      if (path === "/api/bootstrap/owner" && req.method === "POST") {
        if (await ownerExists(env))
          return json({ error: "تم إعداد حساب المالك مسبقًا" }, 409, origin);
        const bootstrapActor = await readToken(req, env);
        if (!bootstrapActor || bootstrapActor.id !== "bootstrap")
          return json({ error: "جلسة الإعداد غير صالحة" }, 401, origin);
        const b = await body(req),
          name = String(b.name || "").trim(),
          username = String(b.username || "").trim(),
          password = String(b.password || "");
        if (!name || !username || password.length < 6)
          return json(
            {
              error:
                "اسم المالك واسم المستخدم وكلمة المرور (6 أحرف على الأقل) مطلوبة",
            },
            400,
            origin,
          );
        try {
          const id = uid();
          await env.DB.prepare(
            "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES(?,?,?,?,?,?,?)",
          )
            .bind(
              id,
              username,
              await hashPassword(password),
              name,
              "owner",
              1,
              now(),
            )
            .run();
          const actor: Actor = { id, username, name, role: "owner" };
          return json(
            {
              token: await createSession(env, actor),
              user: actor,
              kind: "admin",
            },
            201,
            origin,
          );
        } catch {
          return json(
            {
              error: "تعذر إنشاء حساب المالك في قاعدة D1",
            },
            500,
            origin,
          );
        }
      }
      if (path === "/api/auth/login" && req.method === "POST") {
        const b = await body(req),
          username = String(b.username || "").trim(),
          password = String(b.password || "");
        if (!username || !password)
          return json(
            { error: "اسم المستخدم وكلمة المرور مطلوبان" },
            400,
            origin,
          );
        const rateSubject = await loginSubjectHash(req, username);
        const rateState = await loginRateLimit(env, rateSubject);
        if (!rateState.allowed)
          return new Response(
            JSON.stringify({
              error: "تم تجاوز عدد محاولات الدخول. حاول مرة أخرى لاحقًا.",
              retryAfterSeconds: rateState.retryAfterSeconds,
            }),
            {
              status: 429,
              headers: {
                ...cors(origin),
                "retry-after": String(rateState.retryAfterSeconds),
                "content-type": "application/json; charset=utf-8",
              },
            },
          );
        const admin = await env.DB.prepare(
          "SELECT * FROM admin_accounts WHERE username=? LIMIT 1",
        )
          .bind(username)
          .first<any>();
        if (
          admin?.active &&
          (await verifyPassword(password, admin.password_hash))
        ) {
          await clearLoginFailures(env, rateSubject);
          const actor: Actor = {
            id: admin.id,
            username: admin.username,
            name: admin.name,
            role: admin.role,
          };
          await audit(
            env,
            req,
            admin.name,
            `${admin.role}-login`,
            "success",
            null,
            username,
          );
          return json(
            {
              token: await createSession(env, actor),
              user: actor,
              kind: "admin",
            },
            200,
            origin,
          );
        }
        const employee = await env.DB.prepare(
          "SELECT * FROM employees WHERE job_number=? LIMIT 1",
        )
          .bind(username)
          .first<any>();
        if (
          !employee ||
          employee.status !== "active" ||
          !(await verifyPassword(password, employee.pin_hash))
        ) {
          await recordLoginFailure(env, rateSubject);
          await audit(
            env,
            req,
            username,
            "login-failed",
            "rejected",
            employee?.id || null,
            username,
            "invalid credentials",
          );
          return json({ error: "رقم الموظف أو رمز PIN غير صحيح" }, 401, origin);
        }
        await clearLoginFailures(env, rateSubject);
        const incomingDeviceId = String(
          b.deviceId || req.headers.get("x-device-id") || "",
        ).trim();
        const incomingDeviceLabel =
          String(b.deviceLabel || "جهاز غير معروف").trim() || "جهاز غير معروف";
        if (!incomingDeviceId)
          return json(
            { error: "تعذر الحصول على معرف الجهاز من الهاتف. حاول مرة أخرى." },
            400,
            origin,
          );
        const resetPending = Boolean(employee.device_binding_reset_at);
        const resetAuthorization = await env.DB.prepare(
          "SELECT device_id AS deviceId FROM device_rebind_authorizations WHERE employee_id=? LIMIT 1",
        )
          .bind(employee.id)
          .first<{ deviceId: string }>();
        if (
          !isDeviceAllowedForLogin(
            employee.device_binding_reset_at,
            resetAuthorization?.deviceId,
            incomingDeviceId,
          )
        ) {
          return json(
            {
              code: "DEVICE_REBIND_DEVICE_MISMATCH",
              error:
                "هذا الهاتف ليس الهاتف المحدد في موافقة الإدارة. استخدم الهاتف المعتمد أو راجع الإدارة.",
            },
            403,
            origin,
          );
        }
        let boundDeviceId = resetPending
          ? incomingDeviceId
          : String(employee.device_id || "").trim();
        let boundDeviceLabel = resetPending
          ? incomingDeviceLabel
          : String(employee.device_label || "").trim();
        if (
          !resetPending &&
          boundDeviceId &&
          incomingDeviceId !== boundDeviceId
        ) {
          return json(
            {
              code: "DEVICE_ALREADY_BOUND",
              error:
                "هذا الحساب مرتبط بجهاز معتمد آخر. لا يمكن تغيير الجهاز من شاشة الدخول؛ يجب إرسال طلب للإدارة وانتظار الموافقة.",
            },
            403,
            origin,
          );
        }
        if (!boundDeviceId) {
          const saved = await env.DB.prepare(
            "UPDATE employees SET device_id=?,device_label=? WHERE id=? AND (device_id IS NULL OR TRIM(device_id)='') AND device_binding_reset_at IS NULL AND NOT EXISTS (SELECT 1 FROM device_rebind_authorizations WHERE employee_id=employees.id) RETURNING id,device_id,device_label",
          )
            .bind(incomingDeviceId, incomingDeviceLabel, employee.id)
            .first<any>();
          if (!saved?.device_id) {
            const current = await env.DB.prepare(
              "SELECT id,device_id,device_label,device_binding_reset_at AS resetAt FROM employees WHERE id=? LIMIT 1",
            )
              .bind(employee.id)
              .first<any>();
            const currentAuthorization = await env.DB.prepare(
              "SELECT device_id AS deviceId FROM device_rebind_authorizations WHERE employee_id=? LIMIT 1",
            )
              .bind(employee.id)
              .first<{ deviceId: string }>();
            if (
              !isDeviceAllowedForLogin(
                current?.resetAt,
                currentAuthorization?.deviceId,
                incomingDeviceId,
              )
            )
              return json(
                {
                  code: "DEVICE_REBIND_DEVICE_MISMATCH",
                  error:
                    "هذا الهاتف ليس الهاتف المحدد في موافقة الإدارة. استخدم الهاتف المعتمد أو راجع الإدارة.",
                },
                403,
                origin,
              );
            if (current?.resetAt) {
              boundDeviceId = incomingDeviceId;
              boundDeviceLabel = incomingDeviceLabel;
            } else {
              if (!current?.device_id)
                return json(
                  {
                    error:
                      "تعذر حفظ جهاز هذا الموظف في D1. لم يتم تسجيل الدخول حتى لا يتم ربط حسابه بشكل غير صحيح.",
                  },
                  500,
                  origin,
                );
              boundDeviceId = String(current.device_id);
              if (boundDeviceId !== incomingDeviceId)
                return json(
                  {
                    code: "DEVICE_ALREADY_BOUND",
                    error:
                      "هذا الحساب مرتبط بجهاز معتمد آخر. لا يمكن تغيير الجهاز من شاشة الدخول؛ يجب إرسال طلب للإدارة وانتظار الموافقة.",
                  },
                  403,
                  origin,
                );
              boundDeviceLabel = String(
                current.device_label || incomingDeviceLabel,
              );
            }
          } else {
            boundDeviceId = String(saved.device_id);
            boundDeviceLabel = String(
              saved.device_label || incomingDeviceLabel,
            );
          }
          await audit(
            env,
            req,
            employee.name,
            "device-bound",
            "success",
            employee.id,
            employee.job_number,
          );
        }
        const actor: Actor = {
          id: employee.id,
          username: employee.job_number,
          name: employee.name,
          role: "staff",
        };
        await audit(
          env,
          req,
          employee.name,
          "login",
          "success",
          employee.id,
          employee.job_number,
        );
        const fresh = await env.DB.prepare(
          "SELECT * FROM employees WHERE id=? LIMIT 1",
        )
          .bind(employee.id)
          .first<any>();
        const loginUser = employeeOut(
          fresh || {
            ...employee,
            device_id: boundDeviceId,
            device_label: boundDeviceLabel,
          },
        );
        return json(
          {
            token: await createSession(env, actor),
            user: {
              ...loginUser,
              deviceId: boundDeviceId,
              deviceLabel: boundDeviceLabel,
            },
            kind: "employee",
          },
          200,
          origin,
        );
      }
      if (path === "/api/auth/logout" && req.method === "POST") {
        const token =
          req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
          getCookie(req, SESSION_COOKIE);
        if (token) {
          await env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash=?")
            .bind(await hashSessionToken(token))
            .run()
            .catch(() => undefined);
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: {
            ...cors(origin),
            "set-cookie": `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None`,
          },
        });
      }
      const actor = await readToken(req, env);
      if (!actor) return json({ error: "غير مصرح" }, 401, origin);
      if (path === "/api/me" && req.method === "GET")
        return json({ user: actor }, 200, origin);
      if (
        (path === "/api/employee/profile" || path === "/api/employee/me") &&
        req.method === "GET"
      ) {
        if (actor.role !== "staff")
          return json({ error: "هذا المسار مخصص للموظفين" }, 403, origin);
        const row = await env.DB.prepare(
          "SELECT * FROM employees WHERE id=? AND status='active' LIMIT 1",
        )
          .bind(actor.id)
          .first<any>();
        if (!row)
          return json(
            { error: "حساب الموظف غير موجود أو غير نشط" },
            404,
            origin,
          );
        let profileNames = {
          organizationName: null as string | null,
          branchName: null as string | null,
          departmentName: null as string | null,
          locationName: null as string | null,
        };
        if (row.organization_id || row.branch_id || row.department_id || row.location_id) {
          try {
            const names = await env.DB.prepare(
              `SELECT
                organization.name AS organizationName,
                branch.name AS branchName,
                department.name AS departmentName,
                location.name AS locationName
              FROM employees AS employee
              LEFT JOIN organizations AS organization
                ON organization.id = employee.organization_id AND organization.active = 1
              LEFT JOIN branches AS branch
                ON branch.id = employee.branch_id AND branch.active = 1
              LEFT JOIN departments AS department
                ON department.id = employee.department_id AND department.active = 1
              LEFT JOIN locations AS location
                ON location.id = employee.location_id
              WHERE employee.id=? LIMIT 1`,
            )
              .bind(actor.id)
              .first<any>();
            profileNames = {
              organizationName: names?.organizationName || null,
              branchName: names?.branchName || null,
              departmentName: names?.departmentName || null,
              locationName: names?.locationName || null,
            };
          } catch (error) {
            console.warn("employee-profile-identity-names", error);
          }
        }
        return json(
          {
            ...employeeOut(row),
            ...profileNames,
          },
          200,
          origin,
        );
      }
      if (
        path === "/api/employee/attendance-policy" &&
        req.method === "GET"
      ) {
        if (actor.role !== "staff")
          return json({ error: "هذا المسار مخصص للموظفين" }, 403, origin);
        const rows = await env.DB.prepare(
          "SELECT key,value FROM settings WHERE key IN ('allowEarlyCheckIn','earlyCheckInGraceMinutes')",
        ).all<{ key: string; value: string }>();
        const values: Record<string, unknown> = {
          allowEarlyCheckIn: false,
          earlyCheckInGraceMinutes: 30,
        };
        for (const row of rows.results || []) {
          try {
            values[row.key] = JSON.parse(row.value);
          } catch {
            values[row.key] = row.value;
          }
        }
        const allowEarlyCheckIn = values.allowEarlyCheckIn === true;
        const graceMinutes = Math.min(
          180,
          Math.max(
            0,
            Math.floor(Number(values.earlyCheckInGraceMinutes) || 0),
          ),
        );
        return json(
          {
            allowEarlyCheckIn,
            earlyCheckInGraceMinutes: allowEarlyCheckIn ? graceMinutes : 0,
          },
          200,
          origin,
        );
      }
      if (path === "/api/admins" && req.method === "GET") {
        if (!isAdmin(actor.role))
          return json({ error: "غير مصرح" }, 403, origin);
        if (actor.role === "owner") {
          const rows = await env.DB.prepare(
            "SELECT id,username,name,role,active,organization_id AS organizationId,branch_id AS branchId,department_id AS departmentId,created_at AS createdAt FROM admin_accounts ORDER BY name",
          ).all<any>();
          return json(rows.results, 200, origin);
        }
        const adminScope = await env.DB.prepare(
          "SELECT organization_id,branch_id,department_id FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
        )
          .bind(actor.id)
          .first<any>();
        if (!adminScope?.organization_id)
          return json(
            { error: "الحساب الإداري غير مرتبط بنطاق مؤسسي" },
            403,
            origin,
          );
        const rows = await env.DB.prepare(
          "SELECT id,username,name,role,active,organization_id AS organizationId,branch_id AS branchId,department_id AS departmentId,created_at AS createdAt FROM admin_accounts WHERE organization_id=? AND (? IS NULL OR branch_id=?) AND (? IS NULL OR department_id=?) ORDER BY name",
        )
          .bind(
            adminScope.organization_id,
            adminScope.branch_id || null,
            adminScope.branch_id || null,
            adminScope.department_id || null,
            adminScope.department_id || null,
          )
          .all<any>();
        return json(rows.results, 200, origin);
      }
      if (path === "/api/admins" && req.method === "POST") {
        if (!isOwner(actor.role))
          return json({ error: "المالك فقط" }, 403, origin);
        const b = await body(req),
          username = String(b.username || "").trim(),
          name = String(b.name || "").trim(),
          password = String(b.password || ""),
          role = String(b.role || "");
        if (
          !username ||
          !name ||
          password.length < 6 ||
          !["manager", "supervisor"].includes(role)
        )
          return json({ error: "بيانات الحساب غير مكتملة" }, 400, origin);
        const assignment = await resolveOrganizationAssignment(env.DB, actor, {
          organizationId: b.organizationId || "org-default",
          branchId: b.branchId,
          departmentId: b.departmentId,
        });
        if (!assignment)
          return json(
            { error: "نطاق المؤسسة أو الفرع أو القسم غير صالح" },
            400,
            origin,
          );
        try {
          await env.DB.prepare(
            "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,organization_id,branch_id,department_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
          )
            .bind(
              uid(),
              username,
              await hashPassword(password),
              name,
              role,
              1,
              assignment.organizationId,
              assignment.branchId,
              assignment.departmentId,
              now(),
            )
            .run();
          return json({ ok: true }, 201, origin);
        } catch {
          return json(
            {
              error: "تعذر إنشاء الحساب",
            },
            409,
            origin,
          );
        }
      }
      if (path.startsWith("/api/admins/") && req.method === "PATCH") {
        if (!isOwner(actor.role))
          return json({ error: "المالك فقط" }, 403, origin);
        const id = decodeURIComponent(path.split("/").pop() || ""),
          b = await body(req);
        if (b.password)
          await env.DB.prepare(
            "UPDATE admin_accounts SET password_hash=? WHERE id=? AND role!='owner'",
          )
            .bind(await hashPassword(String(b.password)), id)
            .run();
        if (b.name !== undefined || b.active !== undefined)
          await env.DB.prepare(
            "UPDATE admin_accounts SET name=COALESCE(?,name),active=COALESCE(?,active) WHERE id=? AND role!='owner'",
          )
            .bind(
              b.name ?? null,
              b.active === undefined ? null : b.active ? 1 : 0,
              id,
            )
            .run();
        if (b.active === false)
          await env.DB.prepare(
            "UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND user_type='admin' AND revoked_at IS NULL",
          )
            .bind(now(), id)
            .run();
        return json({ ok: true }, 200, origin);
      }
      if (path.startsWith("/api/admins/") && req.method === "DELETE") {
        if (!isOwner(actor.role))
          return json({ error: "المالك فقط" }, 403, origin);
        const id = decodeURIComponent(path.split("/").pop() || "");
        if (!id) return json({ error: "معرّف الحساب غير صالح" }, 400, origin);
        await env.DB.batch([
          env.DB.prepare(
            "UPDATE admin_accounts SET active=0 WHERE id=? AND role!='owner'",
          ).bind(id),
          env.DB.prepare(
            "UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND user_type='admin' AND revoked_at IS NULL",
          ).bind(now(), id),
        ]);
        await audit(
          env,
          req,
          actor.name,
          "admin-archived",
          "success",
          null,
          id,
        );
        return json({ ok: true, archived: true }, 200, origin);
      }
      if (
        path.startsWith("/api/employees/") &&
        req.method === "PATCH" &&
        !path.endsWith("/device") &&
        !path.endsWith("/avatar")
      ) {
        if (!canWrite(actor.role))
          return json({ error: "لا تملك صلاحية الكتابة" }, 403, origin);
        const id = decodeURIComponent(path.split("/").pop() || ""),
          b = await body(req),
          sets: string[] = [],
          values: any[] = [];
        const current = await env.DB.prepare(
          "SELECT * FROM employees WHERE id=? LIMIT 1",
        )
          .bind(id)
          .first<any>();
        if (!current) return json({ error: "الموظف غير موجود" }, 404, origin);
        if (!(await administratorCanAccessEmployee(env.DB, actor, id)))
          return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
        if (b.deviceId !== undefined || b.deviceLabel !== undefined)
          return json(
            {
              error:
                "لا يمكن تغيير جهاز الموظف من نموذج تعديل البيانات. استخدم إجراء إعادة ضبط الجهاز أو طلب إعادة الربط المعتمد.",
              code: "DEVICE_CHANGE_REQUIRES_APPROVAL",
            },
            400,
            origin,
          );
        const scheduleFieldsChanged = [
          "scheduleType",
          "rotationStartDate",
          "rotationDaysOn",
          "rotationDaysOff",
          "workStartTime",
          "workEndTime",
          "workDays",
        ].some((field) => b[field] !== undefined);
        if (scheduleFieldsChanged) {
          const validation = validateEmployeeSchedule({
            scheduleType: b.scheduleType !== undefined ? b.scheduleType : current.schedule_type,
            rotationStartDate: b.rotationStartDate !== undefined ? b.rotationStartDate : current.rotation_start_date,
            rotationDaysOn: b.rotationDaysOn !== undefined ? b.rotationDaysOn : current.rotation_days_on,
            rotationDaysOff: b.rotationDaysOff !== undefined ? b.rotationDaysOff : current.rotation_days_off,
            workStartTime: b.workStartTime !== undefined ? b.workStartTime : current.work_start_time,
            workEndTime: b.workEndTime !== undefined ? b.workEndTime : current.work_end_time,
            workDays: b.workDays,
            workDaysJson: current.work_days_json,
          });
          if (validation.ok === false)
            return json({ error: validation.error }, 400, origin);
        }
        const scopeWasRequested =
          b.organizationId !== undefined ||
          b.branchId !== undefined ||
          b.departmentId !== undefined;
        if (actor.role !== "owner" && scopeWasRequested)
          return json(
            { error: "لا تملك صلاحية تغيير النطاق المؤسسي للموظف" },
            403,
            origin,
          );
        if (actor.role === "owner" && scopeWasRequested) {
          const organizationChanged =
            b.organizationId !== undefined &&
            String(b.organizationId) !== String(current.organization_id || "");
          const assignment = await resolveOrganizationAssignment(
            env.DB,
            actor,
            {
              organizationId: b.organizationId ?? current.organization_id,
              branchId:
                b.branchId !== undefined
                  ? b.branchId
                  : organizationChanged
                    ? null
                    : current.branch_id,
              departmentId:
                b.departmentId !== undefined
                  ? b.departmentId
                  : organizationChanged
                    ? null
                    : current.department_id,
            },
          );
          if (!assignment)
            return json(
              { error: "نطاق المؤسسة أو الفرع أو القسم غير صالح" },
              400,
              origin,
            );
          b.organizationId = assignment.organizationId;
          b.branchId = assignment.branchId;
          b.departmentId = assignment.departmentId;
        }
        let jobNumberChanged = false;
        let previousJobNumber = String(current.job_number || "");
        if (b.jobNumber !== undefined) {
          const nextJobNumber = String(b.jobNumber || "").trim();
          if (!nextJobNumber)
            return json(
              { error: "الرقم الوظيفي لا يمكن أن يكون فارغًا" },
              400,
              origin,
            );
          if (
            nextJobNumber.length > 64 ||
            !/^[A-Za-z0-9_-]+$/.test(nextJobNumber)
          )
            return json(
              {
                error:
                  "الرقم الوظيفي يجب أن يحتوي على أحرف وأرقام و _ أو - فقط وبحد أقصى 64 محرفًا",
              },
              400,
              origin,
            );
          if (nextJobNumber !== previousJobNumber) {
            const duplicate = await env.DB.prepare(
              "SELECT id FROM employees WHERE job_number=? AND id<>? LIMIT 1",
            )
              .bind(nextJobNumber, id)
              .first<any>();
            if (duplicate)
              return json(
                { error: "الرقم الوظيفي مستخدم من موظف آخر" },
                409,
                origin,
              );
            sets.push("job_number=?");
            values.push(nextJobNumber);
            jobNumberChanged = true;
          }
        }
        if (b.locationId !== undefined) {
          b.locationId =
            b.locationId == null || String(b.locationId).trim() === ""
              ? null
              : String(b.locationId).trim();
        }

        for (const [k, col] of Object.entries({
          name: "name",
          status: "status",
          scheduleType: "schedule_type",
          rotationStartDate: "rotation_start_date",
          workStartTime: "work_start_time",
          workEndTime: "work_end_time",
          gracePeriodMinutes: "grace_period_minutes",
          role: "role",
          locationId: "location_id",
          organizationId: "organization_id",
          branchId: "branch_id",
          departmentId: "department_id",
          rotationDaysOn: "rotation_days_on",
          rotationDaysOff: "rotation_days_off",
          avatar: "avatar",
          phone: "phone",
        }))
          if (b[k] !== undefined) {
            sets.push(`${col}=?`);
            values.push(b[k]);
          }
        if (b.pin || b.password) {
          sets.push("pin_hash=?");
          values.push(await hashPassword(String(b.pin || b.password)));
        }
        if (b.specialties !== undefined) {
          if (
            !Array.isArray(b.specialties) ||
            !b.specialties.every((item: unknown) => typeof item === "string")
          ) {
            return json({ error: "قائمة اختصاصات الموظف غير صالحة" }, 400, origin);
          }
          let previousSpecialties: unknown;
          try {
            previousSpecialties = JSON.parse(
              String(current.specialties_json || "[]"),
            );
          } catch {
            return json(
              { error: "تعذر حفظ السجل التاريخي بسبب بيانات اختصاص غير صالحة" },
              409,
              origin,
            );
          }
          if (!Array.isArray(previousSpecialties)) {
            return json(
              { error: "تعذر حفظ السجل التاريخي بسبب بيانات اختصاص غير صالحة" },
              409,
              origin,
            );
          }
          b.specialties = normalizeEmployeeSpecialties(
            b.specialties as unknown[],
          );
          sets.push("specialties_json=?");
          values.push(JSON.stringify(b.specialties));
        }
        if (b.workDays !== undefined) {
          sets.push("work_days_json=?");
          values.push(JSON.stringify(b.workDays));
        }
        if (!sets.length)
          return json(
            { ok: true, employee: employeeOut(current) },
            200,
            origin,
          );

        const transferChanges: LifecycleTransferChanges = {};
        let locationNames:
          | { from: string | null; to: string | null }
          | undefined;

        if (b.locationId !== undefined) {
          const previousLocationId =
            current.location_id == null || current.location_id === ""
              ? null
              : String(current.location_id);
          const nextLocationId =
            b.locationId == null || b.locationId === ""
              ? null
              : String(b.locationId);

          if (previousLocationId !== nextLocationId) {
            transferChanges.location_id = {
              from: previousLocationId,
              to: nextLocationId,
            };

            const locationRows = await env.DB.prepare(
              "SELECT id,name FROM locations WHERE id IN (?,?)",
            )
              .bind(previousLocationId || "", nextLocationId || "")
              .all<{ id: string; name: string }>();
            const locationNamesById = new Map(
              (locationRows.results || []).map((row) => [
                String(row.id),
                String(row.name),
              ]),
            );
            if (nextLocationId && !locationNamesById.has(nextLocationId)) {
              return json({ error: "موقع العمل المحدد غير موجود" }, 400, origin);
            }
            locationNames = {
              from: previousLocationId
                ? locationNamesById.get(previousLocationId) || null
                : null,
              to: nextLocationId
                ? locationNamesById.get(nextLocationId) || null
                : null,
            };
          }
        }

        if (b.specialties !== undefined) {
          const previousSpecialties = JSON.parse(
            String(current.specialties_json || "[]"),
          ) as unknown[];
          const nextSpecialties = b.specialties as unknown[];
          if (
            JSON.stringify(previousSpecialties) !==
            JSON.stringify(nextSpecialties)
          ) {
            transferChanges.specialties_json = {
              from: JSON.stringify(previousSpecialties),
              to: JSON.stringify(nextSpecialties),
            };
          }
        }

        const assignmentChanged =
          Object.keys(transferChanges).length > 0;
        let historyStatements: D1PreparedStatement[];
        if (assignmentChanged) {
          try {
            const lifecycleMetadata = await getLifecycleWriteMetadata(
              env.DB,
              env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
            );
            historyStatements = buildEmployeeTransferHistoryStatements(
              env.DB,
              actor,
              id,
              transferChanges,
              "تحديث موقع الموظف أو اختصاصه",
              lifecycleMetadata,
              "employee-admin-update",
              locationNames ? { locationNames } : {},
            );
          } catch {
            return json(
              {
                error: "تعذر حفظ سجل موقع الموظف واختصاصه التاريخي؛ لم يتم تحديث البيانات.",
              },
              503,
              origin,
            );
          }
        } else {
          historyStatements = [];
        }

        values.push(id);
        const statements: D1PreparedStatement[] = [
          env.DB.prepare(
            `UPDATE employees SET ${sets.join(",")} WHERE id=?`,
          ).bind(...values),
          ...historyStatements,
        ];

        try {
          await env.DB.batch(statements);
        } catch {
          return json(
            {
              error: "تعذر تحديث بيانات الموظف أو حفظ سجل التغيير التاريخي",
            },
            409,
            origin,
          );
        }
        const employee = await env.DB.prepare(
          "SELECT * FROM employees WHERE id=?",
        )
          .bind(id)
          .first<any>();
        if (jobNumberChanged)
          await audit(
            env,
            req,
            actor.name,
            "employee-job-number-update",
            "success",
            id,
            String(employee?.job_number || ""),
            `تغيير الرقم الوظيفي من ${previousJobNumber} إلى ${String(employee?.job_number || "")}`,
          );
        return json(
          {
            ok: true,
            employee: employeeOut(employee),
            ...(jobNumberChanged ? { previousJobNumber } : {}),
          },
          200,
          origin,
        );
      }
      if (path === "/api/organizational-reference" && req.method === "GET") {
        if (!isAdmin(actor.role))
          return json({ error: "غير مصرح" }, 403, origin);
        if (actor.role === "owner") {
          const [organizations, branches, departments, policies] =
            await Promise.all([
              env.DB.prepare(
                "SELECT id,code,name,timezone,active FROM organizations WHERE active=1 ORDER BY name",
              ).all<any>(),
              env.DB.prepare(
                "SELECT id,organization_id AS organizationId,code,name,active FROM branches WHERE active=1 ORDER BY name",
              ).all<any>(),
              env.DB.prepare(
                "SELECT id,organization_id AS organizationId,branch_id AS branchId,code,name,active FROM departments WHERE active=1 ORDER BY name",
              ).all<any>(),
              env.DB.prepare(
                "SELECT id,organization_id AS organizationId,branch_id AS branchId,department_id AS departmentId,version,effective_from AS effectiveFrom,active FROM enterprise_policies WHERE active=1 ORDER BY effective_from DESC",
              ).all<any>(),
            ]);
          return json(
            {
              organizations: organizations.results || [],
              branches: branches.results || [],
              departments: departments.results || [],
              policies: policies.results || [],
            },
            200,
            origin,
          );
        }
        const scope = await env.DB.prepare(
          "SELECT organization_id,branch_id,department_id FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
        )
          .bind(actor.id)
          .first<any>();
        if (!scope?.organization_id)
          return json(
            { error: "الحساب الإداري غير مرتبط بنطاق مؤسسي" },
            403,
            origin,
          );
        const [organization, branches, departments, policies] =
          await Promise.all([
            env.DB.prepare(
              "SELECT id,code,name,timezone,active FROM organizations WHERE id=? AND active=1",
            )
              .bind(scope.organization_id)
              .all<any>(),
            env.DB.prepare(
              "SELECT id,organization_id AS organizationId,code,name,active FROM branches WHERE organization_id=? AND (? IS NULL OR id=?) AND active=1 ORDER BY name",
            )
              .bind(
                scope.organization_id,
                scope.branch_id || null,
                scope.branch_id || null,
              )
              .all<any>(),
            env.DB.prepare(
              "SELECT id,organization_id AS organizationId,branch_id AS branchId,code,name,active FROM departments WHERE organization_id=? AND (? IS NULL OR branch_id=?) AND (? IS NULL OR id IN (SELECT department_id FROM admin_accounts WHERE id=?)) AND active=1 ORDER BY name",
            )
              .bind(
                scope.organization_id,
                scope.branch_id || null,
                scope.branch_id || null,
                scope.department_id || null,
                actor.id,
              )
              .all<any>(),
            env.DB.prepare(
              "SELECT id,organization_id AS organizationId,branch_id AS branchId,department_id AS departmentId,version,effective_from AS effectiveFrom,active FROM enterprise_policies WHERE organization_id=? AND (? IS NULL OR branch_id=?) AND (? IS NULL OR department_id=?) AND active=1 ORDER BY effective_from DESC",
            )
              .bind(
                scope.organization_id,
                scope.branch_id || null,
                scope.branch_id || null,
                scope.department_id || null,
                scope.department_id || null,
              )
              .all<any>(),
          ]);
        return json(
          {
            organizations: organization.results || [],
            branches: branches.results || [],
            departments: departments.results || [],
            policies: policies.results || [],
          },
          200,
          origin,
        );
      }
      if (path === "/api/employees" && req.method === "GET") {
        if (!isAdmin(actor.role))
          return json({ error: "غير مصرح" }, 403, origin);

        const hasPagination =
          url.searchParams.has("page") || url.searchParams.has("pageSize");
        const page = Number(url.searchParams.get("page") || 1);
        const pageSize = Number(url.searchParams.get("pageSize") || 20);
        if (
          !Number.isSafeInteger(page) ||
          page < 1 ||
          !Number.isSafeInteger(pageSize) ||
          pageSize < 1 ||
          pageSize > 100
        ) {
          return json({ error: "معاملات Pagination غير صالحة" }, 400, origin);
        }
        const offset = (page - 1) * pageSize;
        if (!Number.isSafeInteger(offset)) {
          return json({ error: "معاملات Pagination خارج النطاق" }, 400, origin);
        }

        // Keep the legacy array response when no pagination parameters are
        // supplied. Paginated callers share one validated SQL scope for both
        // the count and page queries.
        let scopeWhere = "";
        const scopeBindings: string[] = [];
        if (actor.role !== "owner") {
          const scope = await resolveOrganizationAssignment(
            env.DB,
            actor,
            {},
          );
          if (!scope) {
            return json(
              { error: "الحساب الإداري غير مرتبط بنطاق مؤسسي صالح" },
              403,
              origin,
            );
          }

          scopeWhere = " WHERE organization_id=?";
          scopeBindings.push(scope.organizationId);
          if (scope.branchId) {
            scopeWhere += " AND branch_id=?";
            scopeBindings.push(scope.branchId);
          }
          if (scope.departmentId) {
            scopeWhere += " AND department_id=?";
            scopeBindings.push(scope.departmentId);
          }
        }

        const select = `SELECT id,profile_version,schedule_version,job_number,name,phone,status,device_id,device_label,created_at,schedule_type,rotation_start_date,avatar,work_start_time,work_end_time,rotation_daily_attendance_enabled,rotation_daily_attendance_time,rotation_daily_attendance_grace_minutes,grace_period_minutes,role,job_role,location_id,organization_id,branch_id,department_id,rotation_days_on,rotation_days_off,work_days_json,specialties_json,is_vip,auto_check_in,auto_check_out FROM employees${scopeWhere}`;
        if (hasPagination) {
          const [count, rows] = await Promise.all([
            env.DB.prepare(
              `SELECT COUNT(*) AS count FROM employees${scopeWhere}`,
            )
              .bind(...scopeBindings)
              .first<{ count: number }>(),
            env.DB.prepare(`${select} ORDER BY name,id LIMIT ? OFFSET ?`)
              .bind(...scopeBindings, pageSize, offset)
              .all<any>(),
          ]);
          const employees = await employeesOutWithLifecycle(
            env,
            rows.results || [],
          );
          const total = Number(count?.count || 0);
          return json(
            {
              employees,
              pagination: {
                page,
                pageSize,
                total,
                totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
              },
            },
            200,
            origin,
          );
        }

        const rows = await env.DB.prepare(`${select} ORDER BY name,id`)
          .bind(...scopeBindings)
          .all<any>();
        return json(
          await employeesOutWithLifecycle(env, rows.results || []),
          200,
          origin,
        );
      }
      if (path === "/api/employees" && req.method === "POST") {
        if (!["owner", "manager", "supervisor"].includes(actor.role))
          return json({ error: "لا تملك صلاحية الإضافة" }, 403, origin);
        const b = await body(req),
          jobNumber = String(b.jobNumber || "").trim(),
          name = String(b.name || "").trim(),
          pin = String(b.pin || b.password || "");
        if (
          b.specialties !== undefined &&
          (!Array.isArray(b.specialties) ||
            !b.specialties.every((item: unknown) => typeof item === "string"))
        ) {
          return json({ error: "قائمة اختصاصات الموظف غير صالحة" }, 400, origin);
        }
        const initialSpecialties = normalizeEmployeeSpecialties(
          Array.isArray(b.specialties) ? b.specialties : [],
        );
        if (!jobNumber || !name || pin.length < 4)
          return json(
            { error: "رقم الموظف والاسم ورمز PIN مطلوبة" },
            400,
            origin,
          );
        const scheduleType = String(b.scheduleType || "ADMIN").trim().toUpperCase();
        const normalizeScheduleTime = (value: unknown): string | null => {
          const match = /^(\d{1,2}):([0-5]\d)$/.exec(String(value ?? "").trim());
          if (!match) return null;
          const hour = Number(match[1]);
          if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
          return `${String(hour).padStart(2, "0")}:${match[2]}`;
        };
        const workStartTime = normalizeScheduleTime(b.workStartTime);
        const workEndTime = normalizeScheduleTime(b.workEndTime);
        if (!["ADMIN", "ROTATION"].includes(scheduleType))
          return json({ error: "نوع جدول الدوام غير صالح" }, 400, origin);
        if (!workStartTime || !workEndTime)
          return json(
            { error: "يجب تحديد وقت بداية ونهاية صحيحين لكل موظف بصيغة HH:MM" },
            400,
            origin,
          );
        const rotationStartDate = String(b.rotationStartDate || "").trim();
        if (scheduleType === "ROTATION") {
          const parsedRotationDate = /^\d{4}-\d{2}-\d{2}$/.test(rotationStartDate)
            ? new Date(`${rotationStartDate}T00:00:00.000Z`)
            : null;
          if (!parsedRotationDate || !Number.isFinite(parsedRotationDate.getTime()) ||
              parsedRotationDate.toISOString().slice(0, 10) !== rotationStartDate)
            return json({ error: "يجب تحديد تاريخ بداية مناوبة صحيح بصيغة YYYY-MM-DD" }, 400, origin);
          const onDays = Number(b.rotationDaysOn ?? 4);
          const offDays = Number(b.rotationDaysOff ?? 4);
          if (!Number.isInteger(onDays) || onDays < 1 || onDays > 31 ||
              !Number.isInteger(offDays) || offDays < 0 || offDays > 31)
            return json({ error: "أيام العمل والراحة في المناوبة غير صحيحة" }, 400, origin);
        }
        const scheduleValidation = validateEmployeeSchedule({
          scheduleType,
          workStartTime,
          workEndTime,
          rotationStartDate,
          rotationDaysOn: b.rotationDaysOn ?? 4,
          rotationDaysOff: b.rotationDaysOff ?? 4,
          workDays: b.workDays ?? [],
        });
        if (scheduleValidation.ok === false)
          return json({ error: scheduleValidation.error }, 400, origin);
        const assignment = await resolveOrganizationAssignment(env.DB, actor, {
          organizationId:
            actor.role === "owner"
              ? b.organizationId || "org-default"
              : b.organizationId,
          branchId: b.branchId,
          departmentId: b.departmentId,
        });
        if (!assignment)
          return json(
            { error: "لا يمكن إنشاء الموظف خارج النطاق المؤسسي المصرح به" },
            403,
            origin,
          );
        try {
          const employeeId = String(b.id || uid());
          const createdAt = now();
          const statements: D1PreparedStatement[] = [
            env.DB.prepare(
              `INSERT INTO employees (
                id,
                job_number,
                name,
                phone,
                pin_hash,
                status,
                device_id,
                device_label,
                created_at,
                schedule_type,
                rotation_start_date,
                work_start_time,
                work_end_time,
                grace_period_minutes,
                role,
                job_role,
                location_id,
                organization_id,
                branch_id,
                department_id,
                rotation_days_on,
                rotation_days_off,
                rotation_daily_attendance_enabled,
                rotation_daily_attendance_time,
                rotation_daily_attendance_grace_minutes,
                early_checkout_grace_minutes,
                specialties_json,
                work_days_json,
                avatar
              ) VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
              )`,
            ).bind(
              employeeId,
              jobNumber,
              name,
              String(b.phone || "").trim().slice(0, 32),
              await hashPassword(pin),
              "active",
              null,
              null,
              createdAt,
              scheduleType,
              scheduleType === "ROTATION" ? rotationStartDate : null,
              workStartTime,
              workEndTime,
              Number(b.gracePeriodMinutes ?? 10),
              "staff",
              String(b.jobRole || "").trim().slice(0, 160) || null,
              b.locationId || null,
              assignment.organizationId,
              assignment.branchId,
              assignment.departmentId,
              b.rotationDaysOn ?? null,
              b.rotationDaysOff ?? null,
              b.rotationDailyAttendanceEnabled ? 1 : 0,
              b.rotationDailyAttendanceTime || null,
              Number(b.rotationDailyAttendanceGraceMinutes ?? 0),
              Number(b.earlyCheckoutGraceMinutes ?? 0),
              JSON.stringify(initialSpecialties),
              JSON.stringify(b.workDays || []),
              b.avatar || null,
            ),
          ];
          const lifecycleTable = await env.DB.prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='employee_lifecycle_events' LIMIT 1",
          ).first<{ name: string }>();
          if (!lifecycleTable) {
            return json(
              { error: "يلزم إكمال ترقية سجل دورة حياة الموظف قبل إنشاء موظف جديد" },
              503,
              origin,
            );
          }

          const triggers = await env.DB.prepare(
            "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN ('employee_lifecycle_immutable_update','employee_lifecycle_immutable_delete')",
          ).all<{ name: string }>();
          const triggerNames = new Set((triggers.results || []).map((row) => row.name));
          if (
            !triggerNames.has("employee_lifecycle_immutable_update") ||
            !triggerNames.has("employee_lifecycle_immutable_delete")
          ) {
            return json(
              { error: "يلزم إكمال ترقية سجل دورة حياة الموظف قبل إنشاء موظف جديد" },
              503,
              origin,
            );
          }

          const initialLocationId =
            b.locationId == null || b.locationId === ""
              ? null
              : String(b.locationId);
          const initialLocation = initialLocationId
            ? await env.DB.prepare(
                "SELECT name FROM locations WHERE id=? LIMIT 1",
              ).bind(initialLocationId).first<{ name: string }>()
            : null;
          if (initialLocationId && !initialLocation) {
            return json({ error: "موقع العمل المحدد غير موجود" }, 400, origin);
          }

          const timezone = await getConfiguredSystemTimeZone(
            env.DB,
            env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
          );
          const parts = new Intl.DateTimeFormat("en-CA", {
            timeZone: timezone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).formatToParts(new Date(createdAt));
          const part = (type: string) =>
            parts.find((item) => item.type === type)?.value || "00";
          const effectiveDate = `${part("year")}-${part("month")}-${part("day")}`;
          const hireReason = "تسجيل تعيين الموظف عند إنشاء ملفه";
          const startReason = "تسجيل مباشرة الموظف عند إنشاء ملفه";
          const initialAssignment = {
            locationId: initialLocationId,
            locationName: initialLocation?.name || null,
            specialties: initialSpecialties,
          };

          statements.push(
            env.DB.prepare(
              "INSERT INTO employee_lifecycle_events(id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)",
            ).bind(
              crypto.randomUUID(),
              employeeId,
              "HIRE",
              effectiveDate,
              JSON.stringify({
                source: "employee-create",
                organizationId: assignment.organizationId,
                branchId: assignment.branchId,
                departmentId: assignment.departmentId,
                assignment: initialAssignment,
              }),
              hireReason,
              actor.id,
              createdAt,
            ),
            env.DB.prepare(
              "INSERT INTO employee_lifecycle_events(id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)",
            ).bind(
              crypto.randomUUID(),
              employeeId,
              "START",
              effectiveDate,
              JSON.stringify({ source: "employee-create" }),
              startReason,
              actor.id,
              new Date(Date.parse(createdAt) + 1).toISOString(),
            ),
            env.DB.prepare(
              "INSERT INTO enterprise_audit_log(id,actor_id,actor_name,action,subject,detail,timestamp) VALUES(?,?,?,?,?,?,?)",
            ).bind(
              crypto.randomUUID(),
              actor.id,
              actor.name,
              "employee:lifecycle:hire-start",
              employeeId,
              JSON.stringify({ effectiveDate, hireReason, startReason }),
              createdAt,
            ),
          );
          await env.DB.batch(statements);
          const employee = await env.DB.prepare(
            "SELECT * FROM employees WHERE id=?",
          )
            .bind(employeeId)
            .first<any>();
          return json(
            { ok: true, employee: employeeOut(employee) },
            201,
            origin,
          );
        } catch {
          return json(
            {
              error: "تعذر إنشاء الموظف",
            },
            409,
            origin,
          );
        }
      }
      if (
        path.startsWith("/api/employees/") &&
        req.method === "DELETE" &&
        !path.endsWith("/device")
      ) {
        if (!canWrite(actor.role))
          return json({ error: "لا تملك صلاحية الكتابة" }, 403, origin);

        const employeeId = decodeURIComponent(
          path.split("/").pop() || "",
        ).trim();
        if (!employeeId)
          return json({ error: "معرّف الموظف غير صالح" }, 400, origin);

        const employee = await env.DB.prepare(
          "SELECT id,job_number AS jobNumber,name,status,created_at AS createdAt FROM employees WHERE id=? LIMIT 1",
        )
          .bind(employeeId)
          .first<any>();

        if (!employee) return json({ error: "الموظف غير موجود" }, 404, origin);
        if (!(await administratorCanAccessEmployee(env.DB, actor, employeeId)))
          return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);

        const archiveRequestId = req.headers.get("x-request-id")?.trim() || crypto.randomUUID();
        try {
          // Archive instead of deleting: attendance, leave, payroll, review,
          // audit and compliance history must remain available for retention.
          const timestamp = now();
          const lifecycleTable = await env.DB.prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='employee_lifecycle_events' LIMIT 1",
          ).first<{ name: string }>();
          const employeeSchema = await env.DB.prepare(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='employees' LIMIT 1",
          ).first<{ sql: string }>();
          const archiveStatus = String(employeeSchema?.sql || "").includes("'inactive'")
            ? "inactive"
            : "suspended";
          const statements: D1PreparedStatement[] = [
            env.DB.prepare(
              "UPDATE employees SET status=?,device_id=NULL,device_label=NULL,device_fingerprint=NULL,device_bound_at=NULL,device_last_seen_at=NULL,device_binding_reset_at=? WHERE id=?",
            ).bind(archiveStatus, timestamp, employeeId),
            env.DB.prepare(
              "UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND user_type='employee' AND revoked_at IS NULL",
            ).bind(timestamp, employeeId),
            env.DB.prepare(
              "DELETE FROM device_rebind_authorizations WHERE employee_id=?",
            ).bind(employeeId),
            env.DB.prepare(
              "DELETE FROM employee_passkeys WHERE employee_id=?",
            ).bind(employeeId),
            env.DB.prepare(
              "DELETE FROM webauthn_challenges WHERE employee_id=?",
            ).bind(employeeId),
          ];
          if (lifecycleTable && employee.status !== "inactive" && employee.status !== "terminated") {
            const triggers = await env.DB.prepare(
              "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN ('employee_lifecycle_immutable_update','employee_lifecycle_immutable_delete')",
            ).all<{ name: string }>();
            const triggerNames = new Set((triggers.results || []).map((row) => row.name));
            if (!triggerNames.has("employee_lifecycle_immutable_update") || !triggerNames.has("employee_lifecycle_immutable_delete")) {
              return json({ error: "يلزم إكمال ترقية سجل دورة حياة الموظف قبل الأرشفة" }, 503, origin);
            }
            const timezone = await getConfiguredSystemTimeZone(
              env.DB,
              env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
            );
            const parts = new Intl.DateTimeFormat("en-CA", {
              timeZone: timezone,
              year: "numeric",
              month: "2-digit",
              day: "2-digit",
            }).formatToParts(new Date(timestamp));
            const part = (type: string) => parts.find((item) => item.type === type)?.value || "00";
            const effectiveDate = `${part("year")}-${part("month")}-${part("day")}`;
            const reason = "أرشفة الموظف وإنهاء خدمته مع الاحتفاظ بالسجل التاريخي";
            statements.push(
              env.DB.prepare(
                "INSERT INTO employee_lifecycle_events(id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)",
              ).bind(
                crypto.randomUUID(),
                employeeId,
                "TERMINATE",
                effectiveDate,
                JSON.stringify({ previousStatus: employee.status, nextStatus: "terminated", source: "employee-archive" }),
                reason,
                actor.id,
                timestamp,
              ),
            );
            statements.push(
              env.DB.prepare(
                "INSERT INTO enterprise_audit_log(id,actor_id,actor_name,action,subject,detail,timestamp) VALUES(?,?,?,?,?,?,?)",
              ).bind(
                crypto.randomUUID(),
                actor.id,
                actor.name,
                "employee:lifecycle:terminate",
                employeeId,
                JSON.stringify({ effectiveDate, reason }),
                timestamp,
              ),
            );
          }
          await env.DB.batch(statements);
          await audit(
            env,
            req,
            actor.name,
            "employee-archived",
            "success",
            employeeId,
            String(employee.jobNumber || ""),
            "Employee archived; historical records retained",
          );
        } catch (error) {
          console.error("employee-archive-failed", {
            employeeId,
            requestId: archiveRequestId,
            errorName: error instanceof Error ? error.name : "UnknownError",
          });
          return json(
            {
              error: "تعذرت أرشفة الموظف. لم تُحذف السجلات التاريخية.",
              code: "EMPLOYEE_ARCHIVE_FAILED",
              requestId: archiveRequestId,
            },
            409,
            origin,
          );
        }

        return json(
          {
            ok: true,
            archived: {
              id: employee.id,
              jobNumber: employee.jobNumber,
              name: employee.name,
            },
            // Kept for clients that still read the legacy response property.
            deleted: {
              id: employee.id,
              jobNumber: employee.jobNumber,
              name: employee.name,
            },
          },
          200,
          origin,
        );
      }
      if (
        path.startsWith("/api/employees/") &&
        req.method === "DELETE" &&
        path.endsWith("/device")
      ) {
        if (!canWrite(actor.role))
          return json({ error: "لا تملك صلاحية الكتابة" }, 403, origin);
        const id = decodeURIComponent(path.split("/").slice(-2, -1)[0] || "");
        if (!id || !(await administratorCanAccessEmployee(env.DB, actor, id)))
          return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
        const reset = await clearEmployeeDevice(env, id);
        if (!reset.ok)
          return json(
            { error: "تعذر إعادة ضبط الجهاز. حاول مرة أخرى." },
            409,
            origin,
          );
        await audit(env, req, actor.name, "device-reset", "success", id);
        return json({ ok: true }, 200, origin);
      }
      if (path === "/api/escape-events" && req.method === "GET") {
        if (!isAdmin(actor.role) && actor.role !== "staff")
          return json({ error: "غير مصرح" }, 403, origin);
        const requested = String(
          new URL(req.url).searchParams.get("employeeId") || "",
        ).trim();
        if (actor.role === "staff" && requested && requested !== actor.id)
          return json({ error: "غير مصرح" }, 403, origin);
        const employeeId = actor.role === "staff" ? actor.id : requested;
        const limit = Math.min(
          Math.max(
            Number(new URL(req.url).searchParams.get("limit") || 500),
            1,
          ),
          2000,
        );
        const select =
          "SELECT event.id,event.employee_id AS employeeId,event.job_number AS jobNumber,event.employee_name AS employeeName,event.status,event.timestamp,event.reason,event.actor_id AS actorId,event.actor_name AS actorName,event.lat,event.lng,event.created_at AS createdAt FROM escape_events event";
        if (actor.role === "owner" || actor.role === "staff") {
          const query = employeeId
            ? select +
              " WHERE event.employee_id=? ORDER BY event.timestamp DESC LIMIT ?"
            : select + " ORDER BY event.timestamp DESC LIMIT ?";
          const rows = employeeId
            ? await env.DB.prepare(query).bind(employeeId, limit).all<any>()
            : await env.DB.prepare(query).bind(limit).all<any>();
          return json(rows.results || [], 200, origin);
        }
        if (
          employeeId &&
          !(await administratorCanAccessEmployee(env.DB, actor, employeeId))
        )
          return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
        const scope = await env.DB.prepare(
          "SELECT organization_id,branch_id,department_id FROM admin_accounts WHERE id=? AND active=1 LIMIT 1",
        )
          .bind(actor.id)
          .first<any>();
        if (!scope?.organization_id)
          return json(
            { error: "الحساب الإداري غير مرتبط بنطاق مؤسسي" },
            403,
            origin,
          );
        const scopedFilter =
          " WHERE EXISTS (SELECT 1 FROM employees employee WHERE employee.id=event.employee_id AND employee.organization_id=? AND (? IS NULL OR employee.branch_id=?) AND (? IS NULL OR employee.department_id=?))";
        const query =
          select +
          scopedFilter +
          (employeeId ? " AND event.employee_id=?" : "") +
          " ORDER BY event.timestamp DESC LIMIT ?";
        const params: unknown[] = [
          scope.organization_id,
          scope.branch_id || null,
          scope.branch_id || null,
          scope.department_id || null,
          scope.department_id || null,
        ];
        if (employeeId) params.push(employeeId);
        params.push(limit);
        const rows = await env.DB.prepare(query)
          .bind(...params)
          .all<any>();
        return json(rows.results || [], 200, origin);
      }
      if (path === "/api/escape-events" && req.method === "POST") {
        if (!canWrite(actor.role))
          return json(
            {
              error:
                "المالك أو المدير فقط يستطيعان تسجيل حالة الهروب أو العودة",
            },
            403,
            origin,
          );
        const b = await body(req),
          employeeId = String(b.employeeId || "").trim(),
          status = String(b.status || "").trim();
        if (!employeeId || !["escaped", "returned"].includes(status))
          return json({ error: "بيانات حالة الهروب غير صحيحة" }, 400, origin);
        const employee = await env.DB.prepare(
          "SELECT id,job_number AS jobNumber,name,status FROM employees WHERE id=? LIMIT 1",
        )
          .bind(employeeId)
          .first<any>();
        if (!employee) return json({ error: "الموظف غير موجود" }, 404, origin);
        if (!(await administratorCanAccessEmployee(env.DB, actor, employeeId)))
          return json({ error: "الموظف خارج نطاقك الإداري" }, 403, origin);
        const last = await env.DB.prepare(
          "SELECT status,timestamp FROM escape_events WHERE employee_id=? ORDER BY timestamp DESC LIMIT 1",
        )
          .bind(employeeId)
          .first<any>();
        if (status === "escaped" && last?.status === "escaped")
          return json({ error: "الموظف مسجل بالفعل كحالة هروب" }, 409, origin);
        if (status === "returned" && last?.status !== "escaped")
          return json(
            { error: "لا يمكن تسجيل العودة قبل تسجيل حالة الهروب" },
            409,
            origin,
          );
        const timestamp = now(),
          id = uid(),
          lat = Number(b.lat),
          lng = Number(b.lng),
          safeLat = Number.isFinite(lat) ? lat : null,
          safeLng = Number.isFinite(lng) ? lng : null;
        await env.DB.prepare(
          "INSERT INTO escape_events(id,employee_id,job_number,employee_name,status,timestamp,reason,actor_id,actor_name,lat,lng,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        )
          .bind(
            id,
            employee.id,
            employee.jobNumber,
            employee.name,
            status,
            timestamp,
            String(b.reason || "").trim() || null,
            actor.id,
            actor.name,
            safeLat,
            safeLng,
            timestamp,
          )
          .run();
        await audit(
          env,
          req,
          actor.name,
          status === "escaped" ? "employee-escaped" : "employee-returned",
          "success",
          employee.id,
          employee.jobNumber,
          String(b.reason || "").trim() || null,
        );
        return json(
          {
            ok: true,
            event: {
              id,
              employeeId: employee.id,
              jobNumber: employee.jobNumber,
              employeeName: employee.name,
              status,
              timestamp,
              reason: String(b.reason || "").trim() || null,
              actorId: actor.id,
              actorName: actor.name,
              lat: safeLat,
              lng: safeLng,
              createdAt: timestamp,
            },
          },
          201,
          origin,
        );
      }
      return json({ error: "المسار غير موجود" }, 404, origin);
    } catch {
      return json(
        { error: "تعذر تنفيذ الطلب. أعد المحاولة لاحقًا." },
        500,
        origin,
      );
    }
  },
};
