import { handleDailyStatus } from "./attendance-engine";
import { ensureProfessionalAttendanceFacts } from "./professional-attendance-fact-builder";
import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "./system-timezone";
import {
  buildProfessionalAttendanceReport,
  isReportableEmployeeDay,
} from "./professional-attendance-report-engine";
import { administratorCanAccessEmployee } from "./organizational-scope";

type Env = {
  DB: D1Database;
  APP_ORIGIN?: string;
  APP_ORIGINS?: string;
  APP_TIMEZONE?: string;
};

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const CORS = (origin: string) => ({
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": origin,
  "access-control-allow-credentials": "true",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "GET, OPTIONS",
  "cache-control": "no-store",
  vary: "Origin",
});

const json = (data: unknown, status: number, origin: string) =>
  new Response(JSON.stringify(data), { status, headers: CORS(origin) });

const dayFromRequest = (url: URL) =>
  String(url.searchParams.get("date") || "").trim();
const fromRequest = (url: URL) =>
  String(url.searchParams.get("from") || dayFromRequest(url)).trim();
const toRequest = (url: URL) =>
  String(url.searchParams.get("to") || dayFromRequest(url)).trim();
const systemDay = (date: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")}`;
};

const parseIds = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.map(String).filter(Boolean);
};

async function fetchByIds(
  db: D1Database,
  table: "attendance" | "requests" | "audit",
  ids: string[],
) {
  if (!ids.length) return [];

  const rows: Record<string, unknown>[] = [];
  const chunkSize = 80;

  for (let offset = 0; offset < ids.length; offset += chunkSize) {
    const chunk = ids.slice(offset, offset + chunkSize);
    const placeholders = chunk.map(() => "?").join(",");
    const result = await db
      .prepare(`SELECT * FROM ${table} WHERE id IN (${placeholders})`)
      .bind(...chunk)
      .all();

    rows.push(...((result.results || []) as Record<string, unknown>[]));
  }

  const order = new Map(ids.map((id, index) => [id, index]));
  return rows.sort(
    (a, b) => (order.get(String(a.id)) ?? 0) - (order.get(String(b.id)) ?? 0),
  );
}

async function buildAttendanceCenterDrilldown(
  env: Env,
  attendanceDay: string,
  employeeId: string,
  actor: any,
) {
  const report = await buildProfessionalAttendanceReport(
    env,
    attendanceDay,
    attendanceDay,
    employeeId,
    actor,
  );
  const row = report.rows.find(
    (candidate) =>
      candidate.employeeId === employeeId &&
      candidate.attendanceDay === attendanceDay,
  );
  if (!row) return null;

  const factPromise =
    row.calculationSource === "attendance-engine-live"
      ? Promise.resolve(null)
      : env.DB.prepare(
          "SELECT schedule_snapshot_json FROM attendance_reporting_facts WHERE attendance_day = ? AND employee_id = ? LIMIT 1",
        )
          .bind(attendanceDay, employeeId)
          .first<Record<string, unknown>>();

  const [fact, attendance, requests, audit] = await Promise.all([
    factPromise,
    fetchByIds(env.DB, "attendance", parseIds(row.attendanceEventIds)),
    fetchByIds(env.DB, "requests", parseIds(row.requestIds)),
    fetchByIds(env.DB, "audit", parseIds(row.auditIds)),
  ]);

  let scheduleSnapshot: Record<string, unknown> = {};
  if (typeof fact?.schedule_snapshot_json === "string") {
    try {
      const parsed = JSON.parse(fact.schedule_snapshot_json);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        scheduleSnapshot = parsed as Record<string, unknown>;
      }
    } catch {
      scheduleSnapshot = {};
    }
  }

  const sourceOfTruth =
    row.calculationSource === "attendance-engine-live"
      ? "attendance-engine"
      : "attendance_reporting_facts";

  return {
    ok: true,
    attendanceDay,
    employeeId,
    fact: {
      attendanceDay: row.attendanceDay,
      employeeId: row.employeeId,
      employeeName: row.employeeName,
      jobNumber: row.jobNumber,
      locationId: row.locationId,
      status: row.status,
      attendanceSource: row.attendanceSource,
      scheduleType: row.scheduleType,
      scheduledStart: row.scheduledStart,
      scheduledEnd: row.scheduledEnd,
      expectedMinutes: row.expectedMinutes,
      checkInAt: row.checkInAt,
      checkOutAt: row.checkOutAt,
      workedMinutes: row.workedMinutes,
      lateMinutes: row.lateMinutes,
      earlyLeaveMinutes: row.earlyLeaveMinutes,
      overtimeMinutes: row.overtimeMinutes,
      open: row.open,
      exceptionCode: row.exceptionCode,
      calculationSource: row.calculationSource,
      calculationVersion: row.calculationVersion,
      historicalDataQuality: row.historicalDataQuality,
      dataQualityReason: null,
      timezone: row.timezone,
      computedAt: row.computedAt,
      scheduleSnapshot,
    },
    sources: { attendance, requests, audit },
    trace: {
      attendanceEventIds: row.attendanceEventIds,
      requestIds: row.requestIds,
      auditIds: row.auditIds,
      sourceOfTruth,
      rawSource: "attendance",
      readOnly: true,
      noRawAttendanceMutation: true,
    },
  };
}

async function assertCurrentDayCompleteness(
  from: string,
  to: string,
  report: { rows: Array<{ attendanceDay: string; employeeId: string }> },
  dailyPayload: { employees?: unknown[] },
  timezone: string,
  asOf: Date,
) {
  const today = systemDay(asOf, timezone);
  if (today < from || today > to) return;

  // Match the report's workday policy: REST/HOLIDAY rows and leave/permission
  // rows without a scheduled interval are intentionally omitted. Rotations
  // that have not reached their employee-specific start time are already
  // excluded from the canonical live roster.
  const expectedIds = new Set(
    (Array.isArray(dailyPayload.employees) ? dailyPayload.employees : [])
      .filter((row: any) =>
        isReportableEmployeeDay(
          today,
          String(row?.status || ""),
          undefined,
          true,
          row?.scheduledStart ? String(row.scheduledStart) : null,
          row?.scheduledEnd ? String(row.scheduledEnd) : null,
          timezone,
          asOf,
        ),
      )
      .map((row: any) => String(row?.employeeId || ""))
      .filter(Boolean),
  );

  if (!expectedIds.size) return;

  const actualIds = new Set(
    report.rows
      .filter((row) => row.attendanceDay === today)
      .map((row) => String(row.employeeId))
      .filter(Boolean),
  );

  if (actualIds.size !== expectedIds.size) {
    throw new Error(
      `لم يكتمل التقرير الحالي: تم احتساب ${actualIds.size} من أصل ${expectedIds.size} موظفًا. أعد المحاولة بعد اكتمال مزامنة بيانات الحضور.`,
    );
  }

  for (const expectedId of expectedIds) {
    if (!actualIds.has(expectedId)) {
      throw new Error(
        "لم يكتمل التقرير الحالي: توجد سجلات موظفين مفقودة من مصدر الحضور الرسمي.",
      );
    }
  }
}

export async function handleAttendanceCenter(
  req: Request,
  env: Env,
  actor: any,
) {
  const url = new URL(req.url);
  const requestOrigin = String(req.headers.get("origin") || "")
    .trim()
    .replace(/\/$/, "");
  const origin =
    requestOrigin ||
    String(env.APP_ORIGINS || env.APP_ORIGIN || "*")
      .split(",")[0]
      .trim() ||
    "*";

  if (req.method === "OPTIONS")
    return new Response(null, { status: 204, headers: CORS(origin) });
  if (req.method !== "GET")
    return json({ error: "الطريقة غير مدعومة" }, 405, origin);
  if (
    !actor ||
    !["owner", "manager", "supervisor"].includes(String(actor.role))
  ) {
    return json({ error: "غير مصرح" }, 403, origin);
  }

  const timezone = await getConfiguredSystemTimeZone(
    env.DB,
    env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
  );
  const asOf = new Date();
  const date = dayFromRequest(url);
  const from = fromRequest(url);
  const to = toRequest(url);
  if (!DAY_RE.test(date) || !DAY_RE.test(from) || !DAY_RE.test(to)) {
    return json({ error: "التاريخ أو الفترة الزمنية غير صالحة" }, 400, origin);
  }

  const employeeId =
    String(url.searchParams.get("employeeId") || "").trim() || undefined;

  if (
    employeeId &&
    !(await administratorCanAccessEmployee(env.DB, actor, employeeId))
  ) {
    return json({ error: "سجل التقرير المطلوب غير موجود" }, 404, origin);
  }

  try {
    if (url.searchParams.get("drilldown") === "1") {
      if (from !== to || !employeeId || date !== from) {
        return json(
          { error: "التفصيل يحتاج يومًا واحدًا وموظفًا محددًا" },
          400,
          origin,
        );
      }
      const detail = await buildAttendanceCenterDrilldown(
        env,
        from,
        employeeId,
        actor,
      );
      if (!detail)
        return json({ error: "سجل التقرير المطلوب غير موجود" }, 404, origin);
      return json(detail, 200, origin);
    }

    const dailyStatus = await handleDailyStatus(
      new Request(
        `https://internal/api/manager/daily-status?date=${encodeURIComponent(date)}`,
        {
          method: "GET",
          headers: req.headers,
        },
      ),
      env,
      actor,
      false,
      timezone,
      asOf,
    );
    if (!dailyStatus.ok) {
      const payload = await dailyStatus
        .json()
        .catch(() => ({ error: "تعذر قراءة مركز الحضور" }));
      return json(payload, dailyStatus.status, origin);
    }

    const live = (await dailyStatus.json().catch(() => ({}))) as {
      employees?: unknown[];
    };
    const currentDayOnly = from === to && from === systemDay(asOf, timezone);

    // A daily report must include every employee reportable at this request's
    // evaluation time, not merely facts already materialized by background
    // refreshes. Reuse today's canonical live snapshot; materialize historical
    // single-day reports as needed. Rotations before their configured start time
    // remain outside the report, and raw attendance remains read-only.
    if (from === to && !currentDayOnly) {
      await ensureProfessionalAttendanceFacts(
        env,
        from,
        to,
        actor,
        employeeId,
        timezone,
        asOf,
      );
    }

    const report = await buildProfessionalAttendanceReport(
      env,
      from,
      to,
      employeeId,
      actor,
      {
        asOf,
        ...(currentDayOnly
          ? { rebuildStaleFacts: false, liveStatusPayload: live }
          : {}),
      },
    );

    await assertCurrentDayCompleteness(from, to, report, live, timezone, asOf);

    return json(
      {
        ok: true,
        centerVersion: "1.3",
        timezone,
        date,
        from,
        to,
        attendance: live,
        report,
        integrity: {
          readOnly: true,
          noRawAttendanceMutation: true,
          attendanceSource: "attendance-engine",
          historicalReportSource: "attendance_reporting_facts",
        },
      },
      200,
      origin,
    );
  } catch (error) {
    console.error(
      "attendance center failed",
      error instanceof Error ? error.name : "UnknownError",
    );
    return json({ error: "تعذر قراءة مركز الحضور والتقارير" }, 500, origin);
  }
}
