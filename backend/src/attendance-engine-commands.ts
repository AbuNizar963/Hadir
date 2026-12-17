import {
  dateKey,
  getAttendanceShift,
  getAttendanceShiftForDay,
  localDateTime,
} from "./attendance-period";
import { handleDailyStatus } from "./attendance-engine";
import { refreshProfessionalAttendanceFact } from "./professional-attendance-fact-builder";
import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "./system-timezone";
import { mirrorLegacyAttendanceEvent } from "./enterprise/mirror";
import { resolveEmployeeAttendanceLocation } from "./attendance-location";
import { isDeviceAllowedForLogin } from "./deviceSecurity";

type Env = { DB: D1Database; APP_TIMEZONE?: string };
const TZ = DEFAULT_SYSTEM_TIME_ZONE;
const DEFAULT_EARLY_CHECK_IN_GRACE_MINUTES = 30;
const DEFAULT_LATE_CHECKOUT_GRACE_MINUTES = 30;
const MAX_POLICY_MINUTES = 180;
const json = (data: unknown, status = 200, origin = "*") =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-headers":
        "content-type, authorization, x-device-id",
      "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
      "cache-control": "no-store",
    },
  });
function coordinate(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? Number(n.toFixed(7)) : NaN;
}
const EARTH_RADIUS_METERS = 6371000;
function distanceMeters(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
) {
  const lat1 = (aLat * Math.PI) / 180,
    lat2 = (bLat * Math.PI) / 180,
    dLat = ((bLat - aLat) * Math.PI) / 180,
    dLng = ((bLng - aLng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const safe = Math.min(1, Math.max(0, h));
  return Number(
    (
      EARTH_RADIUS_METERS *
      2 *
      Math.atan2(Math.sqrt(safe), Math.sqrt(1 - safe))
    ).toFixed(2),
  );
}
export function currentShift(employee: any, now: Date, timeZone = TZ) {
  if (String(employee.scheduleType || "").toUpperCase() === "ROTATION")
    return getAttendanceShiftForDay(employee, dateKey(now, timeZone), timeZone);

  // getAttendanceShift already resolves an active administrative shift from
  // either the current local day or the previous local day. Its isWorkDay
  // value is based on the shift's start day; rechecking today's weekday here
  // incorrectly rejects overnight shifts after midnight.
  return getAttendanceShift(employee, now, timeZone);
}

export function trustedAttendanceShift(
  employee: any,
  type: "check-in" | "check-out",
  timestamp: string,
  timeZone = TZ,
) {
  const targetTime = Date.parse(timestamp);
  if (!Number.isFinite(targetTime)) return null;

  const targetDay = dateKey(new Date(targetTime), timeZone);
  const previousDay = new Date(
    Date.parse(`${targetDay}T00:00:00.000Z`) - 86_400_000,
  )
    .toISOString()
    .slice(0, 10);
  const candidates = [
    getAttendanceShiftForDay(employee, targetDay, timeZone),
    getAttendanceShiftForDay(employee, previousDay, timeZone),
  ];

  return (
    candidates.find((candidate) => {
      if (!candidate.isWorkDay) return false;
      if (type === "check-in") {
        return (
          candidate.start.getTime() <= targetTime &&
          targetTime < candidate.end.getTime()
        );
      }
      return (
        candidate.start.getTime() < targetTime &&
        targetTime <= candidate.end.getTime() + 60_000
      );
    }) || null
  );
}
type AttendanceDeviceBindingResult =
  | { allowed: true; firstBind: boolean }
  | {
      allowed: false;
      code:
        | "DEVICE_ALREADY_BOUND"
        | "DEVICE_APPROVED_DEVICE_MISMATCH"
        | "DEVICE_IDENTITY_UNAVAILABLE";
    };

export async function ensureAttendanceDeviceBinding(
  db: D1Database,
  employee: {
    id: string;
    deviceId?: string | null;
    deviceBindingResetAt?: string | null;
    deviceBindingAllowedId?: string | null;
  },
  incomingDeviceId: string,
): Promise<AttendanceDeviceBindingResult> {
  const deviceId = incomingDeviceId.trim();
  if (!deviceId)
    return { allowed: false, code: "DEVICE_IDENTITY_UNAVAILABLE" };

  if (
    !isDeviceAllowedForLogin(
      employee.deviceBindingResetAt,
      employee.deviceBindingAllowedId,
      deviceId,
    )
  )
    return {
      allowed: false,
      code: "DEVICE_APPROVED_DEVICE_MISMATCH",
    };

  const currentDeviceId = String(employee.deviceId || "").trim();
  const resetPending = Boolean(employee.deviceBindingResetAt);
  if (currentDeviceId && (!resetPending || currentDeviceId === deviceId)) {
    // A manual reset has no target authorization. If the old device id survived
    // a partial reset, do not let that same device reuse the stale binding.
    if (
      resetPending &&
      !employee.deviceBindingAllowedId &&
      currentDeviceId === deviceId
    )
      return { allowed: false, code: "DEVICE_ALREADY_BOUND" };
    return currentDeviceId === deviceId
      ? { allowed: true, firstBind: false }
      : { allowed: false, code: "DEVICE_ALREADY_BOUND" };
  }

  const write = await db
    .prepare(
      `UPDATE employees
       SET device_id=?,
           device_binding_reset_at=CASE
             WHEN NOT EXISTS (
               SELECT 1 FROM device_rebind_authorizations
               WHERE employee_id=employees.id
             ) THEN NULL
             ELSE device_binding_reset_at
           END
       WHERE id=?
         AND (
           device_id IS NULL
           OR TRIM(device_id)=''
           OR device_binding_reset_at IS NOT NULL
         )
         AND device_binding_reset_at IS ?
         AND (
           NOT EXISTS (
             SELECT 1 FROM device_rebind_authorizations
             WHERE employee_id=employees.id
           )
           OR EXISTS (
             SELECT 1 FROM device_rebind_authorizations
             WHERE employee_id=employees.id AND device_id=?
           )
         )`,
    )
    .bind(
      deviceId,
      employee.id,
      employee.deviceBindingResetAt || null,
      deviceId,
    )
    .run();

  if (Number(write.meta?.changes || 0) === 1)
    return { allowed: true, firstBind: true };

  const current = await db
    .prepare(
      "SELECT device_id AS deviceId, device_binding_reset_at AS resetAt, (SELECT device_id FROM device_rebind_authorizations WHERE employee_id=employees.id LIMIT 1) AS allowedDeviceId FROM employees WHERE id=? AND status='active' LIMIT 1",
    )
    .bind(employee.id)
    .first<any>();

  if (
    !isDeviceAllowedForLogin(
      current?.resetAt,
      current?.allowedDeviceId,
      deviceId,
    )
  )
    return {
      allowed: false,
      code: "DEVICE_APPROVED_DEVICE_MISMATCH",
    };

  const persistedDeviceId = String(current?.deviceId || "").trim();
  if (persistedDeviceId === deviceId)
    return { allowed: true, firstBind: false };
  return {
    allowed: false,
    code: persistedDeviceId
      ? "DEVICE_ALREADY_BOUND"
      : "DEVICE_IDENTITY_UNAVAILABLE",
  };
}

async function employeeLocation(db: D1Database, employeeId: string) {
  const employee = await db
    .prepare(
      `SELECT
         id,
         job_number AS jobNumber,
         name,
         status,
         device_id AS deviceId,
         device_binding_reset_at AS deviceBindingResetAt,
         (
           SELECT device_id
           FROM device_rebind_authorizations
           WHERE employee_id=employees.id
           LIMIT 1
         ) AS deviceBindingAllowedId,
         location_id AS locationId,
         schedule_type AS scheduleType,
         rotation_start_date AS rotationStartDate,
         rotation_days_on AS rotationDaysOn,
         rotation_days_off AS rotationDaysOff,
         work_start_time AS workStartTime,
         work_end_time AS workEndTime,
         work_days_json AS workDaysJson,
         rotation_daily_attendance_enabled AS rotationDailyAttendanceEnabled,
         rotation_daily_attendance_time AS rotationDailyAttendanceTime,
         rotation_daily_attendance_grace_minutes AS rotationDailyAttendanceGraceMinutes
       FROM employees
       WHERE id=? AND status='active'
       LIMIT 1`,
    )
    .bind(employeeId)
    .first<any>();
  if (!employee) return null;
  const rows = await db
    .prepare(
      "SELECT id,name,lat,lng,radius_meters AS radiusMeters FROM locations ORDER BY name",
    )
    .all<any>();
  const list = rows.results || [];
  const selected = resolveEmployeeAttendanceLocation(
    employee.locationId,
    list,
  );
  if (!selected) return null;
  const lat = coordinate(selected.lat),
    lng = coordinate(selected.lng),
    radius = Number(selected.radiusMeters);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    !Number.isFinite(radius) ||
    radius <= 0
  )
    return null;
  return {
    employee,
    location: {
      id: String(selected.id),
      name: String(selected.name || "الموقع"),
      lat,
      lng,
      radiusMeters: radius,
    },
  };
}
async function attendancePolicy(db: D1Database) {
  const rows = await db
    .prepare(
      "SELECT key,value FROM settings WHERE key IN ('allowEarlyCheckIn','earlyCheckInGraceMinutes','allowLateCheckOut','lateCheckOutGraceMinutes')",
    )
    .all<{ key: string; value: string }>();
  const values: Record<string, unknown> = {
    allowEarlyCheckIn: false,
    earlyCheckInGraceMinutes: DEFAULT_EARLY_CHECK_IN_GRACE_MINUTES,
    allowLateCheckOut: false,
    lateCheckOutGraceMinutes: DEFAULT_LATE_CHECKOUT_GRACE_MINUTES,
  };
  for (const row of rows.results || []) {
    try {
      values[row.key] = JSON.parse(row.value);
    } catch {
      values[row.key] = row.value;
    }
  }
  const earlyEnabled = values.allowEarlyCheckIn === true;
  const lateEnabled = values.allowLateCheckOut === true;
  const earlyGrace = Math.min(
    MAX_POLICY_MINUTES,
    Math.max(0, Math.floor(Number(values.earlyCheckInGraceMinutes) || 0)),
  );
  const lateGrace = Math.min(
    MAX_POLICY_MINUTES,
    Math.max(0, Math.floor(Number(values.lateCheckOutGraceMinutes) || 0)),
  );
  return {
    allowEarlyCheckIn: earlyEnabled,
    earlyCheckInGraceMinutes: earlyEnabled ? earlyGrace : 0,
    allowLateCheckOut: lateEnabled,
    lateCheckOutGraceMinutes: lateEnabled ? lateGrace : 0,
  };
}
async function earlyCheckoutMinutes(db: D1Database, employeeId: string) {
  const row = await db
    .prepare(
      "SELECT early_checkout_minutes AS earlyCheckoutMinutes FROM employee_checkout_policies WHERE employee_id=? LIMIT 1",
    )
    .bind(employeeId)
    .first<any>();
  const value = Number(row?.earlyCheckoutMinutes);
  return Number.isFinite(value) && value > 0
    ? Math.min(Math.floor(value), 1440)
    : 0;
}
async function approvedEarlyCheckoutToday(
  db: D1Database,
  employeeId: string,
  now: Date,
  timeZone = TZ,
) {
  const today = dateKey(now, timeZone);
  const rows = await db
    .prepare(
      "SELECT type,status,created_at AS createdAt FROM requests WHERE employee_id=? AND type='checkout' ORDER BY created_at DESC LIMIT 50",
    )
    .bind(employeeId)
    .all<any>();
  return (rows.results || []).some((r: any) => {
    if (!["approved", "confirmed"].includes(String(r.status || "").toLowerCase())) return false;
    const createdAt = new Date(String(r.createdAt || ""));
    return Number.isFinite(createdAt.getTime()) && dateKey(createdAt, timeZone) === today;
  });
}

export async function validateCheckoutWindow(
  db: D1Database,
  employeeId: string,
  now: Date,
  shift: { start: Date; end: Date },
  timeZone = TZ,
  allowScheduledAutomatic = false,
) {
  const policy = await attendancePolicy(db);
  const graceEnd = new Date(
    shift.end.getTime() + policy.lateCheckOutGraceMinutes * 60_000,
  );
  if (!allowScheduledAutomatic && now.getTime() > graceEnd.getTime()) {
    return {
      allowed: false,
      error: policy.allowLateCheckOut
        ? `انتهت مهلة الانصراف المتأخر (${policy.lateCheckOutGraceMinutes} دقيقة).`
        : "انتهى وقت الدوام ولا يسمح النظام حاليًا بالانصراف بعد نهايته.",
      graceEnd,
    };
  }
  if (now.getTime() < shift.end.getTime()) {
    const allowedMinutes = await earlyCheckoutMinutes(db, employeeId);
    const inside =
      allowedMinutes > 0 &&
      now.getTime() >= Math.max(shift.start.getTime(), shift.end.getTime() - allowedMinutes * 60_000);
    if (!inside && !(await approvedEarlyCheckoutToday(db, employeeId, now, timeZone))) {
      return { allowed: false, error: "لم ينتهِ وقت دوامك بعد", graceEnd };
    }
  }
  return { allowed: true, error: null, graceEnd };
}
function scopedRows(
  rows: any[],
  shift: { start: Date; end: Date },
  now?: Date,
  startOverride?: Date,
) {
  const start = startOverride || shift.start;
  const upper = Math.min(
    shift.end.getTime() + 60000,
    now ? now.getTime() + 30000 : shift.end.getTime() + 60000,
  );
  return rows
    .filter((r: any) => {
      const t = Date.parse(String(r.timestamp));
      if (!Number.isFinite(t) || t < start.getTime() || t > upper) return false;
      const afterShiftStart =
        t > shift.start.getTime() ||
        (t === shift.start.getTime() && r.type !== "check-out");
      const beforeEnd =
        t < shift.end.getTime() ||
        (r.type === "check-out" && t <= upper);
      return afterShiftStart && beforeEnd;
    })
    .sort(
      (a: any, b: any) =>
        Date.parse(String(a.timestamp)) - Date.parse(String(b.timestamp)),
    );
}
function checkoutRows(
  rows: any[],
  shift: { start: Date; end: Date; kind: "ADMIN" | "ROTATION" },
  now: Date,
  rotationDaysOn = 1,
  startOverride?: Date,
  lateGraceMinutes = 0,
  timeZone = TZ,
) {
  const addDaysToKey = (day: string, amount: number) => {
    const [year, month, date] = day.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, date + amount))
      .toISOString()
      .slice(0, 10);
  };
  const localMidnightAfterDay = (day: string) =>
    localDateTime(addDaysToKey(day, 1), "00:00", timeZone);
  const startDay = dateKey(shift.start, timeZone);
  const finalDay = addDaysToKey(
    startDay,
    Math.max(0, Math.floor(Number(rotationDaysOn) || 1) - 1),
  );
  const baseCutoff =
    shift.kind === "ROTATION"
      ? new Date(
          Math.max(
            shift.end.getTime(),
            localMidnightAfterDay(finalDay).getTime(),
          ),
        )
      : localMidnightAfterDay(dateKey(shift.end, timeZone));
  const cutoff = new Date(baseCutoff.getTime() + lateGraceMinutes * 60000);
  const upper = Math.min(cutoff.getTime() - 1, now.getTime() + 30000);
  const start = startOverride || shift.start;
  return rows
    .filter((r: any) => {
      const t = Date.parse(String(r.timestamp));
      if (!Number.isFinite(t) || t < start.getTime() || t > upper) return false;
      const afterShiftStart =
        t > shift.start.getTime() ||
        (t === shift.start.getTime() && r.type !== "check-out");
      const beforeCutoff =
        t < shift.end.getTime() || r.type === "check-out";
      return afterShiftStart && beforeCutoff;
    })
    .sort(
      (a: any, b: any) =>
        Date.parse(String(a.timestamp)) - Date.parse(String(b.timestamp)),
    );
}
function dailyAttendanceWindow(employee: any, now: Date, timeZone = TZ) {
  const day = dateKey(now, timeZone);
  const time = String(employee.rotationDailyAttendanceTime || "12:00");
  if (!/^\d{1,2}:\d{2}$/.test(time)) return null;
  const checkpoint = localDateTime(day, time, timeZone);
  return { checkpoint };
}
async function expectedQrCode(db: D1Database) {
  const row = await db
    .prepare("SELECT value FROM settings WHERE key='qrCode' LIMIT 1")
    .first<any>()
    .catch(() => null);
  if (!row) return "";
  try {
    const parsed = JSON.parse(String(row.value ?? ""));
    return typeof parsed === "string"
      ? parsed.trim()
      : String(parsed?.value ?? "").trim();
  } catch {
    return String(row.value || "").trim();
  }
}
export async function refreshCanonicalStatus(env: Env, actor: any, now: Date) {
  try {
    const timezone = await getConfiguredSystemTimeZone(
      env.DB,
      env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
    );
    const day = dateKey(now, timezone);
    await handleDailyStatus(
      new Request(
        `https://hadir.local/api/manager/daily-status?date=${encodeURIComponent(day)}`,
        { method: "GET" },
      ),
      env,
      actor,
      true,
      timezone,
    );
    const employees = await env.DB.prepare(
      "SELECT id,schedule_type AS scheduleType,rotation_start_date AS rotationStartDate,rotation_days_on AS rotationDaysOn,rotation_days_off AS rotationDaysOff,work_start_time AS workStartTime,work_end_time AS workEndTime,work_days_json AS workDaysJson,grace_period_minutes AS gracePeriodMinutes FROM employees WHERE status='active'",
    ).all<any>();
    const corrections: any[] = [];
    for (const employee of employees.results || []) {
      if (String(employee.scheduleType || "").toUpperCase() === "ROTATION")
        continue;
      const shift = getAttendanceShift(employee, now, timezone);
      if (!shift.isWorkDay || !shift.start) continue;
      const grace = Math.max(
        0,
        Math.min(180, Number(employee.gracePeriodMinutes ?? 10)),
      );
      if (now.getTime() < shift.start.getTime() + grace * 60000)
        corrections.push(
          env.DB.prepare(
            "UPDATE daily_attendance_status SET status='NOT_STARTED',computed_at=? WHERE attendance_day=? AND employee_id=? AND status='ABSENT'",
          ).bind(new Date().toISOString(), day, employee.id),
        );
    }
    if (corrections.length) await env.DB.batch(corrections);
  } catch (error) {
    console.error("attendance status refresh failed", error);
  }
}
export async function handleEmployeeAttendance(
  req: Request,
  env: Env,
  actor: any,
  origin: string,
  trustedTimestamp?: string,
  internal = false,
) {
  if (actor?.role !== "staff") return null;
  if (req.method === "GET") {
    const requestedLimit = Math.min(
      Math.max(Number(new URL(req.url).searchParams.get("limit") || 100), 1),
      2000,
    );
    const rows = await env.DB.prepare(
      "SELECT id,employee_id AS employeeId,job_number AS jobNumber,employee_name AS employeeName,type,timestamp,lat,lng,distance_meters AS distanceMeters,device_id AS deviceId,ip,qr_code AS qrCode,location_id AS locationId FROM attendance WHERE employee_id=? ORDER BY timestamp DESC LIMIT ?",
    )
      .bind(actor.id, requestedLimit)
      .all<any>();
    return json(rows.results || [], 200, origin);
  }
  if (req.method !== "POST")
    return json({ error: "الطريقة غير مدعومة" }, 405, origin);
  const b = (await req.json().catch(() => ({}))) as any;
  const type = String(b.type || "");
  if (type !== "check-in" && type !== "check-out")
    return json({ error: "نوع الحضور غير صحيح" }, 400, origin);
  const lat = coordinate(b.lat),
    lng = coordinate(b.lng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  )
    return json({ error: "إحداثيات GPS غير صالحة" }, 400, origin);
  const fresh = await employeeLocation(env.DB, actor.id);
  if (!fresh)
    return json(
      {
        error:
          "لم يتم تعيين موقع عمل صالح لهذا الموظف؛ يرجى تحديد موقعه من إعدادات الموظفين",
      },
      409,
      origin,
    );
  const distance = distanceMeters(
    lat,
    lng,
    fresh.location.lat,
    fresh.location.lng,
  );
  if (distance > fresh.location.radiusMeters)
    return json(
      {
        error: `أنت خارج نطاق موقع العمل. المسافة ${distance} م، والنطاق ${fresh.location.radiusMeters} م.`,
      },
      403,
      origin,
    );
  const deviceId = String(
    req.headers.get("x-device-id") || b.deviceId || "",
  ).trim();
  if (!internal) {
    if (!deviceId)
      return json({ error: "معرف الجهاز مطلوب لتسجيل الحضور" }, 400, origin);
    const binding = await ensureAttendanceDeviceBinding(
      env.DB,
      {
        id: String(fresh.employee.id),
        deviceId: fresh.employee.deviceId,
        deviceBindingResetAt: fresh.employee.deviceBindingResetAt,
        deviceBindingAllowedId: fresh.employee.deviceBindingAllowedId,
      },
      deviceId,
    );
    if (!binding.allowed) {
      const approvedMismatch =
        binding.code === "DEVICE_APPROVED_DEVICE_MISMATCH";
      return json(
        {
          code: binding.code,
          error: approvedMismatch
            ? "هذا الهاتف ليس الهاتف المحدد في موافقة الإدارة. استخدم الهاتف المعتمد أو راجع الإدارة."
            : "هذا الجهاز غير موثق لهذا الحساب. استخدم الجهاز المسجل للحضور.",
        },
        403,
        origin,
      );
    }
  }
  if (!internal) {
    const expectedQr = await expectedQrCode(env.DB);
    const submittedQr = String(b.qrCode || "").trim();
    if (!expectedQr)
      return json(
        { error: "رمز QR للحضور غير مهيأ في إعدادات النظام" },
        503,
        origin,
      );
    if (!submittedQr || submittedQr !== expectedQr)
      return json(
        { error: "رمز QR غير صحيح أو لا يخص موقع العمل" },
        403,
        origin,
      );
  }
  const timezone = await getConfiguredSystemTimeZone(
    env.DB,
    env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
  );
  const now = new Date();
  const eventDate = trustedTimestamp ? new Date(trustedTimestamp) : now;
  if (!Number.isFinite(eventDate.getTime()))
    return json({ error: "وقت تسجيل الحضور غير صالح" }, 400, origin);
  let shift = currentShift(fresh.employee, now, timezone);
  const rows = await env.DB.prepare(
    "SELECT id,type,timestamp FROM attendance WHERE employee_id=? ORDER BY timestamp DESC LIMIT 500",
  )
    .bind(actor.id)
    .all<any>();
  const trustedShift =
    internal && trustedTimestamp
      ? trustedAttendanceShift(fresh.employee, type, trustedTimestamp, timezone)
      : null;
  if (trustedShift) {
    shift = trustedShift;
  } else if (type === "check-out") {
    const latestCheckIn = (rows.results || [])
      .filter(
        (r: any) =>
          r.type === "check-in" &&
          Number.isFinite(Date.parse(String(r.timestamp || ""))),
      )
      .sort(
        (a: any, b: any) =>
          Date.parse(String(b.timestamp)) - Date.parse(String(a.timestamp)),
      )[0];
    if (latestCheckIn) {
      const checkInTime = new Date(String(latestCheckIn.timestamp));
      const candidate = getAttendanceShiftForDay(
        fresh.employee,
        dateKey(checkInTime, timezone),
        timezone,
      );
      const checkInBelongsToPreviousShift =
        shift.isWorkDay && checkInTime.getTime() < shift.start.getTime();
      if (
        candidate.isWorkDay &&
        (!shift.isWorkDay || checkInBelongsToPreviousShift) &&
        checkInTime.getTime() >=
          candidate.start.getTime() - MAX_POLICY_MINUTES * 60000 &&
        checkInTime.getTime() <= candidate.end.getTime() + 60000
      )
        shift = candidate;
    }
  }
  if (!shift.isWorkDay)
    return json({ error: "لا يوجد دوام للموظف الآن" }, 403, origin);
  const policy = await attendancePolicy(env.DB);
  const earlyWindowStart = new Date(
    shift.start.getTime() - policy.earlyCheckInGraceMinutes * 60000,
  );
  const periodRows = scopedRows(
    rows.results || [],
    shift,
    now,
    earlyWindowStart,
  );
  const localDay = dateKey(now, timezone);
  const [localYear, localMonth, localDate] = localDay.split("-").map(Number);
  const nextLocalDay = new Date(
    Date.UTC(localYear, localMonth - 1, localDate + 1),
  )
    .toISOString()
    .slice(0, 10);
  const attendanceDayEnd = localDateTime(
    nextLocalDay,
    "00:00",
    timezone,
  ).getTime();
  const dailyMode =
    String(fresh.employee.scheduleType || "").toUpperCase() === "ROTATION" &&
    Number(fresh.employee.rotationDailyAttendanceEnabled) === 1;
  const dailyRows = dailyMode
    ? (rows.results || []).filter((r: any) => {
        const ts = Date.parse(String(r.timestamp || ""));
        return (
          Number.isFinite(ts) && dateKey(new Date(ts), timezone) === localDay
        );
      })
    : periodRows;
  const lastCheckOutRows =
    type === "check-out" && !dailyMode
      ? checkoutRows(
          rows.results || [],
          shift,
          now,
          Number(fresh.employee.rotationDaysOn),
          earlyWindowStart,
          policy.lateCheckOutGraceMinutes,
          timezone,
        )
      : periodRows;
  const last = lastCheckOutRows[lastCheckOutRows.length - 1];
  if (type === "check-in") {
    if (dailyMode) {
      const window = dailyAttendanceWindow(fresh.employee, now, timezone);
      if (!window)
        return json(
          { error: "إعداد وقت التسجيل اليومي غير صالح" },
          409,
          origin,
        );
      if (now.getTime() < window.checkpoint.getTime())
        return json(
          {
            error: `يبدأ التسجيل اليومي الساعة ${String(fresh.employee.rotationDailyAttendanceTime || "12:00")}.`,
          },
          403,
          origin,
        );
      if (now.getTime() >= attendanceDayEnd)
        return json(
          { error: "انتهى اليوم ولا يمكن تسجيل حضور يومي إضافي" },
          403,
          origin,
        );
    } else if (now.getTime() < shift.start.getTime()) {
      if (!policy.allowEarlyCheckIn)
        return json(
          {
            error:
              "لم يبدأ وقت العمل بعد. تسجيل الحضور المبكر غير مسموح حاليًا.",
          },
          403,
          origin,
        );
      if (now.getTime() < earlyWindowStart.getTime())
        return json(
          {
            error: `يمكن تسجيل الحضور قبل بداية العمل بحد أقصى ${policy.earlyCheckInGraceMinutes} دقيقة.`,
          },
          403,
          origin,
        );
    }
    if (dailyRows.some((r: any) => r.type === "check-in"))
      return json(
        {
          error: dailyMode
            ? "تم تسجيل الحضور اليومي مسبقًا لهذا اليوم"
            : "تم تسجيل الحضور مسبقًا لهذه الفترة",
        },
        409,
        origin,
      );
  } else {
    if (!last || last.type !== "check-in")
      return json(
        { error: "لا يمكن تسجيل الانصراف قبل تسجيل الحضور" },
        409,
        origin,
      );
    const automaticSource =
      internal && String(b.deviceId || "").startsWith("CENTRAL_AUTO:");
    const checkout = await validateCheckoutWindow(
      env.DB,
      String(actor.id),
      now,
      shift,
      timezone,
      automaticSource,
    );
    if (!checkout.allowed)
      return json({ error: checkout.error }, 403, origin);
  }
  const challengeId = internal ? null : String(b.challengeId || "").trim();
  if (!internal && !challengeId)
    return json({ error: "تحقق الحضور مطلوب. أعد المحاولة." }, 403, origin);
  const ip = req.headers.get("CF-Connecting-IP") || "unknown";
  const id = crypto.randomUUID();
  const timestamp = eventDate.toISOString();
  const qrCode = internal ? "CENTRAL_ENGINE" : String(b.qrCode || "");
  const deviceBindingGuard = internal
    ? "1=1"
    : `EXISTS (
        SELECT 1
        FROM employees bound_employee
        WHERE bound_employee.id=?
          AND bound_employee.status='active'
          AND bound_employee.device_id=?
          AND (
            (
              bound_employee.device_binding_reset_at IS NULL
              AND NOT EXISTS (
                SELECT 1
                FROM device_rebind_authorizations approved
                WHERE approved.employee_id=bound_employee.id
              )
            )
            OR (
              bound_employee.device_binding_reset_at IS NOT NULL
              AND EXISTS (
                SELECT 1
                FROM device_rebind_authorizations approved
                WHERE approved.employee_id=bound_employee.id
                  AND approved.device_id=?
              )
            )
          )
      )`;
  const deviceBindingGuardParams = internal
    ? []
    : [fresh.employee.id, deviceId, deviceId];
  let insertResult;
  if (type === "check-in") {
    const guardStart = dailyMode
      ? (dailyAttendanceWindow(
          fresh.employee,
          now,
          timezone,
        )?.checkpoint.getTime() ?? shift.start.getTime())
      : earlyWindowStart.getTime();
    const guardEnd = dailyMode ? attendanceDayEnd : shift.end.getTime() + 60000;
    insertResult = await env.DB.prepare(
      `INSERT INTO attendance(id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code,location_id,challenge_id)
       SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?
       WHERE NOT EXISTS (
         SELECT 1 FROM attendance
         WHERE employee_id=? AND type='check-in' AND timestamp>=? AND timestamp<=?
       )
       AND ${deviceBindingGuard}`,
    )
      .bind(
        id,
        fresh.employee.id,
        fresh.employee.jobNumber,
        fresh.employee.name,
        type,
        timestamp,
        lat,
        lng,
        distance,
        deviceId || "unknown",
        ip,
        qrCode,
        fresh.location.id,
        challengeId,
        fresh.employee.id,
        new Date(guardStart).toISOString(),
        new Date(guardEnd).toISOString(),
        ...deviceBindingGuardParams,
      )
      .run();
  } else {
    insertResult = await env.DB.prepare(
      `INSERT INTO attendance(id,employee_id,job_number,employee_name,type,timestamp,lat,lng,distance_meters,device_id,ip,qr_code,location_id,challenge_id)
       SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?
       WHERE NOT EXISTS (
         SELECT 1 FROM attendance
         WHERE employee_id=? AND type='check-out' AND timestamp>=? AND timestamp<=?
       )
       AND ${deviceBindingGuard}`,
    )
      .bind(
        id,
        fresh.employee.id,
        fresh.employee.jobNumber,
        fresh.employee.name,
        type,
        timestamp,
        lat,
        lng,
        distance,
        deviceId || "unknown",
        ip,
        qrCode,
        fresh.location.id,
        challengeId,
        fresh.employee.id,
        shift.start.toISOString(),
        new Date(now.getTime() + 30000).toISOString(),
        ...deviceBindingGuardParams,
      )
      .run();
  }
  if (!Number(insertResult.meta?.changes || 0)) {
    if (!internal) {
      const currentBinding = await env.DB.prepare(
        "SELECT device_id AS deviceId, device_binding_reset_at AS resetAt, (SELECT device_id FROM device_rebind_authorizations WHERE employee_id=employees.id LIMIT 1) AS allowedDeviceId FROM employees WHERE id=? AND status='active' LIMIT 1",
      )
        .bind(fresh.employee.id)
        .first<any>();
      const deviceAllowed = isDeviceAllowedForLogin(
        currentBinding?.resetAt,
        currentBinding?.allowedDeviceId,
        deviceId,
      );
      if (
        String(currentBinding?.deviceId || "").trim() !== deviceId ||
        !deviceAllowed
      )
        return json(
          {
            code: deviceAllowed
              ? "DEVICE_BINDING_CHANGED"
              : "DEVICE_APPROVED_DEVICE_MISMATCH",
            error:
              "تغير اعتماد جهاز الموظف أثناء تسجيل الحضور. أعد تسجيل الدخول من الجهاز المعتمد.",
          },
          403,
          origin,
        );
    }
    return json(
      {
        error:
          type === "check-in"
            ? dailyMode
              ? "تم تسجيل الحضور اليومي مسبقًا لهذا اليوم"
              : "تم تسجيل الحضور مسبقًا لهذه الفترة"
            : "تم تسجيل الانصراف مسبقًا لهذه الفترة",
      },
      409,
      origin,
    );
  }
  await mirrorLegacyAttendanceEvent(env.DB, {
    id,
    employeeId: fresh.employee.id,
    type,
    timestamp,
    timezone,
    sourceHint: String(req.headers.get("x-attendance-source") || ""),
    internal,
    deviceId: deviceId || "unknown",
    ip,
    qrCode,
  });
  await env.DB.prepare(
    "INSERT INTO audit(id,employee_id,job_number,actor_name,action,result,reason,timestamp,device_id,ip,lat,lng,distance_meters) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
  )
    .bind(
      crypto.randomUUID(),
      fresh.employee.id,
      fresh.employee.jobNumber,
      fresh.employee.name,
      type,
      "success",
      internal
        ? String(req.headers.get("x-attendance-source") || "central-engine")
        : null,
      timestamp,
      deviceId || "unknown",
      ip,
      lat,
      lng,
      distance,
    )
    .run()
    .catch(() => undefined);
  const record = {
    id,
    employeeId: fresh.employee.id,
    jobNumber: fresh.employee.jobNumber,
    employeeName: fresh.employee.name,
    type,
    timestamp,
    lat,
    lng,
    distanceMeters: distance,
    deviceId: deviceId || "unknown",
    ip,
    qrCode,
    locationId: fresh.location.id,
  };
  await refreshCanonicalStatus(
    env,
    { ...actor, id: fresh.employee.id, role: "staff" },
    now,
  );
  await refreshProfessionalAttendanceFact(
    env,
    dateKey(eventDate, timezone),
    { ...actor, id: fresh.employee.id, role: "staff" },
    fresh.employee.id,
  );
  return json({ ok: true, record }, 201, origin);
}
