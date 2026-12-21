import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "./system-timezone";
import { publicHolidayForDay } from "./public-holidays";
import { holidayNameFromLocalCalendar } from "./holiday-calendar";
import {
  calculatePermissionShiftAdjustment,
  type ApprovedPermissionInterval,
} from "./permission-intervals";
import { getAdministrativeWorkDays, getRotationScheduleConfiguration, isAdministrativeWorkDaysConfigurationValid } from "./attendance-period";
import { resolveTimeZoneAt } from "./enterprise/repository";
type Env = {
  DB: D1Database;
  APP_ORIGIN?: string;
  APP_TIMEZONE?: string;
};
function buildHrLeaveCompletionPredicate(
  columnNames: Set<string>,
  alias: string,
) {
  const returnedConditions: string[] = [];
  if (columnNames.has("completed_at")) {
    returnedConditions.push(`${alias}.completed_at IS NOT NULL`);
  }
  if (columnNames.has("actual_return_at")) {
    returnedConditions.push(`${alias}.actual_return_at IS NOT NULL`);
  }
  const returnedPredicate = returnedConditions.length
    ? ` OR (${alias}.status = 'returned' AND (${returnedConditions.join(" OR ")}))`
    : "";
  return `(${alias}.status IN ('approved', 'extended', 'partially_cancelled')${returnedPredicate})`;
}

const TZ = DEFAULT_SYSTEM_TIME_ZONE;
const DAY_MS = 86400000;
const TZ_PARTS_FORMATTERS = new Map<string, Intl.DateTimeFormat>();
type Status =
  | "PRESENT"
  | "LATE"
  | "ABSENT"
  | "REST"
  | "LEAVE"
  | "PERMISSION"
  | "ESCAPED"
  | "NOT_STARTED"
  | "HOLIDAY"
  | "INVALID";
const statusLabel = (status: Status) =>
  ({
    PRESENT: "حاضر",
    LATE: "حضور متأخر",
    ABSENT: "غائب",
    REST: "يوم راحة مجدول",
    LEAVE: "إجازة معتمدة",
    PERMISSION: "استئذان معتمد",
    ESCAPED: "هارب",
    NOT_STARTED: "لم يحِن موعد الدوام",
    HOLIDAY: "عطلة رسمية",
    INVALID: "خلل في جدول الدوام",
  })[status];
function lateNote(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  const hourLabel = (value: number) =>
    value === 1
      ? "ساعة"
      : value === 2
        ? "ساعتين"
        : value <= 10
          ? `${value} ساعات`
          : `${value} ساعة`;
  const minuteLabel = (value: number) =>
    value === 1
      ? "دقيقة"
      : value === 2
        ? "دقيقتين"
        : value <= 10
          ? `${value} دقائق`
          : `${value} دقيقة`;
  return hours
    ? `تأخر ${hourLabel(hours)}${remainingMinutes ? ` و${minuteLabel(remainingMinutes)}` : ""}`
    : `تأخر ${minuteLabel(remainingMinutes)}`;
}
type EmployeeRow = {
  id: string;
  name: string;
  jobNumber: string;
  phone?: string | null;
  status: string;
  scheduleType: string;
  workStartTime: string | null;
  workEndTime: string | null;
  workDaysJson: string | null;
  rotationStartDate: string | null;
  rotationDaysOn: number | null;
  rotationDaysOff: number | null;
  rotationDailyAttendanceEnabled: number | null;
  rotationDailyAttendanceTime: string | null;
  rotationDailyAttendanceGraceMinutes: number | null;
  gracePeriodMinutes: number | null;
  isVip: number | null;
  autoCheckIn: number | null;
  autoCheckOut: number | null;
  scheduleHistoryQuality?: "current-day" | "effective-dated" | "unverified";
  nameHistoryQuality?: "current-day" | "lifecycle-reconstructed" | "unverified";
  jobNumberHistoryQuality?: "current-day" | "lifecycle-reconstructed" | "unverified";
  phoneHistoryQuality?: "current-day" | "lifecycle-reconstructed" | "unverified";
};
/**
 * Apply an effective-dated schedule snapshot without consulting mutable
 * employee schedule columns. Invalid or incomplete snapshots are rejected so
 * callers can distinguish missing history from a valid historical schedule.
 */
export function applyHistoricalScheduleAssignment<T extends EmployeeRow>(
  employee: T,
  scheduleJson: string,
): T {
  let snapshot: Record<string, any>;
  try {
    const parsed: unknown = JSON.parse(scheduleJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return employee;
    snapshot = parsed as Record<string, any>;
  } catch {
    return employee;
  }

  const next = { ...employee };
  const kind = String(snapshot.kind || "").trim().toUpperCase();
  const segments = Array.isArray(snapshot.segments) ? snapshot.segments : [];
  if (segments.length !== 1) return employee;
  const firstSegment = segments[0] &&
    typeof segments[0] === "object" &&
    !Array.isArray(segments[0])
      ? segments[0] as Record<string, unknown>
      : undefined;
  const validClockTime = (value: unknown) =>
    typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

  if (kind === "ROTATION") {
    const rotation = snapshot.rotation;
    if (!rotation || typeof rotation !== "object" || Array.isArray(rotation)) return employee;
    const anchorDate = String(rotation.anchorDate || "");
    const startTime = rotation.startTime ?? firstSegment?.start;
    const onDays = Number(rotation.onDays);
    const offDays = Number(rotation.offDays);
    const grace = Number(snapshot.graceMinutes);
    const dailyAttendanceEnabled = rotation.dailyAttendanceEnabled;
    const dailyAttendanceGrace = Number(rotation.dailyAttendanceGraceMinutes);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(anchorDate) ||
      !Number.isFinite(Date.parse(anchorDate + "T00:00:00.000Z")) ||
      new Date(anchorDate + "T00:00:00.000Z").toISOString().slice(0, 10) !== anchorDate ||
      !validClockTime(startTime) ||
      !Number.isInteger(onDays) || onDays < 1 || onDays > 31 ||
      !Number.isInteger(offDays) || offDays < 0 || offDays > 31 ||
      !Number.isInteger(grace) || grace < 0 || grace > 180 ||
      typeof dailyAttendanceEnabled !== "boolean" ||
      !Number.isInteger(dailyAttendanceGrace) || dailyAttendanceGrace < 0 || dailyAttendanceGrace > 180
    ) return employee;
    next.scheduleType = "ROTATION";
    next.rotationStartDate = anchorDate;
    next.rotationDaysOn = onDays;
    next.rotationDaysOff = offDays;
    next.workStartTime = String(startTime);
    next.gracePeriodMinutes = grace;
    next.rotationDailyAttendanceEnabled = dailyAttendanceEnabled ? 1 : 0;
    if (rotation.dailyAttendanceTime == null || rotation.dailyAttendanceTime === "") {
      if (dailyAttendanceEnabled) return employee;
      next.rotationDailyAttendanceTime = null;
    } else if (validClockTime(rotation.dailyAttendanceTime)) {
      next.rotationDailyAttendanceTime = String(rotation.dailyAttendanceTime);
    } else {
      return employee;
    }
    next.rotationDailyAttendanceGraceMinutes = dailyAttendanceGrace;
    return next;
  }

  if (kind === "FIXED" || kind === "ADMIN") {
    const start = firstSegment?.start;
    const end = firstSegment?.end;
    const grace = Number(snapshot.graceMinutes);
    if (
      !validClockTime(start) ||
      !validClockTime(end) ||
      !Array.isArray(snapshot.workDays) ||
      !snapshot.workDays.length ||
      !Number.isInteger(grace) || grace < 0 || grace > 180
    ) {
      return employee;
    }
    const workDays = snapshot.workDays.map(Number);
    if (workDays.some((day: number) => !Number.isInteger(day) || day < 0 || day > 6)) {
      return employee;
    }
    next.scheduleType = "ADMIN";
    next.workStartTime = String(start);
    next.workEndTime = String(end);
    next.workDaysJson = JSON.stringify([...new Set(workDays)]);
    if (Number.isFinite(grace) && grace >= 0 && grace <= 180) {
      next.gracePeriodMinutes = grace;
    }
    return next;
  }

  return employee;
}

/**
 * Resolve employment eligibility from the immutable lifecycle ledger.
 * Unknown event types do not change status; missing history uses the stored
 * status and is never backfilled with an invented employment date.
 */
export function resolveEmployeeStatusOnDay(
  events: Array<{
    id: string;
    eventType: string;
    effectiveDate: string;
    createdAt?: string;
  }>,
  day: string,
  fallback: string,
  currentDay = day,
): string {
  const ordered = [...events].sort(
    (a, b) =>
      String(b.effectiveDate).localeCompare(String(a.effectiveDate)) ||
      String(b.createdAt || "").localeCompare(String(a.createdAt || "")) ||
      String(b.id || "").localeCompare(String(a.id || "")),
  );
  const statusFor = (eventType: string): string | null => {
    const type = String(eventType || "").toUpperCase();
    if (["HIRE", "START", "RESUME", "RETURN", "REHIRE"].includes(type)) return "active";
    if (["SUSPEND", "LEAVE"].includes(type)) return "suspended";
    if (type === "TERMINATE") return "terminated";
    return null;
  };
  for (const event of ordered) {
    if (String(event.effectiveDate || "") > day) continue;
    const status = statusFor(event.eventType);
    if (status) return status;
  }
  const firstStatusEvent = [...events]
    .filter((event) => statusFor(event.eventType) !== null)
    .sort(
      (a, b) =>
        String(a.effectiveDate).localeCompare(String(b.effectiveDate)) ||
        String(a.createdAt || "").localeCompare(String(b.createdAt || "")) ||
        String(a.id || "").localeCompare(String(b.id || "")),
    )[0];
  const firstType = String(firstStatusEvent?.eventType || "").toUpperCase();
  if (["HIRE", "START", "RESUME", "RETURN"].includes(firstType)) return "suspended";
  if (firstType === "REHIRE") return "terminated";
  if (firstType === "TERMINATE") return fallback === "suspended" ? "suspended" : "active";
  if (["SUSPEND", "LEAVE"].includes(firstType)) return "active";
  // A current status is not evidence of employment eligibility on an earlier
  // date. Without a status event, retain only the current-day fallback.
  return day === currentDay ? fallback : "unverified";
}

/**
 * Reconstruct display identity by reversing only identity changes that became
 * effective after the requested day. Missing historical values remain unknown
 * (empty) rather than being fabricated from today's employee record.
 */
export function reconstructEmployeeIdentityOnDay<
  T extends { name: string; jobNumber: string; phone?: string | null },
>(
  employee: T,
  events: Array<{ eventType: string; effectiveDate: string; dataJson: string; createdAt?: string; id?: string }>,
  day: string,
  currentDay: string,
): T & {
  nameHistoryQuality: "current-day" | "lifecycle-reconstructed" | "unverified";
  jobNumberHistoryQuality: "current-day" | "lifecycle-reconstructed" | "unverified";
  phoneHistoryQuality: "current-day" | "lifecycle-reconstructed" | "unverified";
} {
  const identity = { ...employee };
  const history = {
    name: { hasEvidence: false, complete: true },
    jobNumber: { hasEvidence: false, complete: true },
    phone: { hasEvidence: false, complete: true },
  };
  const fields = [
    { key: "name" as const, eventKey: "name" },
    { key: "jobNumber" as const, eventKey: "job_number" },
    { key: "phone" as const, eventKey: "phone" },
  ];
  const ordered = [...events].sort(
    (a, b) =>
      String(b.effectiveDate).localeCompare(String(a.effectiveDate)) ||
      String(b.createdAt || "").localeCompare(String(a.createdAt || "")) ||
      String(b.id || "").localeCompare(String(a.id || "")),
  );

  for (const event of ordered) {
    const reverseChange = String(event.effectiveDate || "") > day;
    let payload: unknown;
    try {
      payload = JSON.parse(String(event.dataJson || "{}"));
    } catch {
      // A malformed future TRANSFER event may contain an identity change that
      // cannot be inspected. Fail closed rather than presenting today's value
      // as a verified historical identity.
      if (reverseChange && String(event.eventType || "").toUpperCase() === "TRANSFER") {
        for (const field of fields) history[field.key].complete = false;
      }
      continue;
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) continue;
    const changes = (payload as Record<string, unknown>).identityChanges;
    if (!changes || typeof changes !== "object" || Array.isArray(changes)) continue;
    const identityChanges = changes as Record<string, unknown>;

    for (const field of fields) {
      if (!Object.prototype.hasOwnProperty.call(identityChanges, field.eventKey)) continue;
      const change = identityChanges[field.eventKey];
      const validChange = Boolean(
        change &&
        typeof change === "object" &&
        !Array.isArray(change) &&
        Object.prototype.hasOwnProperty.call(change, "from") &&
        Object.prototype.hasOwnProperty.call(change, "to"),
      );

      if (!validChange) {
        if (reverseChange) history[field.key].complete = false;
        continue;
      }

      history[field.key].hasEvidence = true;
      if (reverseChange) {
        const previousValue = (change as Record<string, unknown>).from;
        Object.assign(identity, {
          [field.key]: previousValue == null ? "" : String(previousValue),
        });
      }
    }
  }

  const quality = (key: keyof typeof history) =>
    day === currentDay
      ? "current-day" as const
      : history[key].hasEvidence && history[key].complete
        ? "lifecycle-reconstructed" as const
        : "unverified" as const;

  // If valid evidence exists but another future change for the same field is
  // incomplete, clear the reconstructed value. Fields with no usable history
  // retain the legacy value but remain marked unverified; report builders must
  // not treat that fallback as a historical fact.
  if (history.name.hasEvidence && !history.name.complete) identity.name = "";
  if (history.jobNumber.hasEvidence && !history.jobNumber.complete) identity.jobNumber = "";
  if (history.phone.hasEvidence && !history.phone.complete) identity.phone = "";

  return {
    ...identity,
    nameHistoryQuality: quality("name"),
    jobNumberHistoryQuality: quality("jobNumber"),
    phoneHistoryQuality: quality("phone"),
  };
}

type DailyStatusStoredRow = {
  employeeId: string;
  status: string;
  checkInAt: string | null;
  checkOutAt: string | null;
  scheduleType: string;
};
type ScheduleResult = {
  work: boolean;
  status: "WORK" | "REST" | "NOT_STARTED" | "INVALID";
  start: Date | null;
  end: Date | null;
  dailyAttendanceStart?: Date | null;
  dailyAttendanceDeadline?: Date | null;
};
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "GET, OPTIONS",
  "cache-control": "no-store",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
function tzParts(date: Date, timeZone = TZ) {
  let formatter = TZ_PARTS_FORMATTERS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    TZ_PARTS_FORMATTERS.set(timeZone, formatter);
  }
  const p = formatter.formatToParts(date);
  const get = (t: string) => p.find((x) => x.type === t)?.value || "";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
  };
}
function wallClockAsUtc(date: Date, timeZone: string) {
  const p = tzParts(date, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
}
const dayKey = (date: Date, timeZone = TZ) => {
  const p = tzParts(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
};
const dayNumber = (day: string) =>
  Date.UTC(
    Number(day.slice(0, 4)),
    Number(day.slice(5, 7)) - 1,
    Number(day.slice(8, 10)),
  ) / DAY_MS;
const addDays = (day: string, n: number) =>
  new Date((dayNumber(day) + n) * DAY_MS).toISOString().slice(0, 10);
function parseTime(value: string | null | undefined, fallback: string) {
  const f = /(\d{1,2}):(\d{2})/.exec(fallback);
  const m = /(\d{1,2}):(\d{2})/.exec(String(value || ""));
  const h = Number(m?.[1] ?? f?.[1] ?? 9),
    min = Number(m?.[2] ?? f?.[2] ?? 0);
  return {
    h: Number.isFinite(h) ? Math.min(23, Math.max(0, h)) : 9,
    m: Number.isFinite(min) ? Math.min(59, Math.max(0, min)) : 0,
  };
}
const minutesBetween = (
  from: string | null | undefined,
  to: string | null | undefined,
) => {
  if (!from || !to) return null;
  const a = Date.parse(from),
    b = Date.parse(to);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  return Math.round((b - a) / 60000);
};
function localDateTimeUtc(
  day: string,
  time: string | null | undefined,
  timeZone = TZ,
) {
  const t = parseTime(time, "09:00");
  const wallTime = Date.UTC(
    Number(day.slice(0, 4)),
    Number(day.slice(5, 7)) - 1,
    Number(day.slice(8, 10)),
    t.h,
    t.m,
  );
  const offsets = new Set<number>();
  for (const delta of [-36, -12, 0, 12, 36]) {
    const probe = new Date(wallTime + delta * 60 * 60 * 1000);
    offsets.add(
      Math.round(
        (wallClockAsUtc(probe, timeZone) -
          Math.floor(probe.getTime() / 60000) * 60000) /
          60000,
      ),
    );
  }
  const candidates = [...offsets].map(
    (offset) => new Date(wallTime - offset * 60000),
  );
  const exact = candidates.filter(
    (candidate) => wallClockAsUtc(candidate, timeZone) === wallTime,
  );
  if (exact.length) return exact.sort((a, b) => a.getTime() - b.getTime())[0];
  const after = candidates
    .map((candidate) => ({
      candidate,
      wall: wallClockAsUtc(candidate, timeZone),
    }))
    .filter((item) => item.wall > wallTime)
    .sort(
      (a, b) =>
        a.wall - b.wall || a.candidate.getTime() - b.candidate.getTime(),
    );
  return after[0]?.candidate || candidates[0] || new Date(wallTime);
}
function rotationParams(employee: EmployeeRow, timeZone = TZ) {
  const configuration = getRotationScheduleConfiguration(employee);
  if (!configuration) return null;

  const firstStart = localDateTimeUtc(
    configuration.startDay,
    configuration.startTime,
    timeZone,
  );

  return {
    startDay: configuration.startDay,
    startTime: configuration.startTime,
    firstStart,
    on: configuration.onDays,
    cycle: configuration.cycleDays,
  };
}
function rotationScheduleAt(
  employee: EmployeeRow,
  instant: Date,
  timeZone = TZ,
) {
  const p = rotationParams(employee, timeZone);
  if (!p)
    return { work: false, status: "INVALID" as const, start: null, end: null };
  if (instant.getTime() < p.firstStart.getTime())
    return {
      work: false,
      status: "NOT_STARTED" as const,
      start: null,
      end: null,
    };
  const targetDay = dayKey(instant, timeZone),
    elapsedDays = dayNumber(targetDay) - dayNumber(p.startDay);
  if (elapsedDays < 0)
    return {
      work: false,
      status: "NOT_STARTED" as const,
      start: null,
      end: null,
    };
  const cycleIndex = Math.floor(elapsedDays / p.cycle),
    cycleDay = elapsedDays - cycleIndex * p.cycle;
  const periodStartDay = addDays(p.startDay, cycleIndex * p.cycle);
  const periodStart = localDateTimeUtc(periodStartDay, p.startTime, timeZone);
  const periodEnd = localDateTimeUtc(
    addDays(periodStartDay, p.on),
    p.startTime,
    timeZone,
  );
  if (
    cycleDay < p.on ||
    (cycleDay === p.on && instant.getTime() < periodEnd.getTime())
  )
    return {
      work: true,
      status: "WORK" as const,
      start: periodStart,
      end: periodEnd,
    };
  return {
    work: false,
    status: "REST" as const,
    start: periodStart,
    end: periodEnd,
  };
}
export function isRotationVisibleDay(
  employee: Pick<
    EmployeeRow,
    | "scheduleType"
    | "workStartTime"
    | "rotationStartDate"
    | "rotationDaysOn"
    | "rotationDaysOff"
  >,
  day: string,
  timeZone = TZ,
  asOf = new Date(),
) {
  const kind = String(employee.scheduleType || "")
    .trim()
    .toUpperCase();
  if (kind !== "ROTATION") return true;
  const schedule = rotationScheduleAt(
    employee as EmployeeRow,
    localDateTimeUtc(day, employee.workStartTime || "09:00", timeZone),
    timeZone,
  );
  // Invalid rotation schedules must remain visible in reports so managers
  // can correct the employee configuration; never hide them as non-working.
  if (schedule.status === "INVALID") return true;
  if (schedule.start && asOf.getTime() < schedule.start.getTime()) return false;
  if (schedule.work) {
    return true;
  }
  return (
    schedule.status === "REST" &&
    !!schedule.end &&
    dayKey(schedule.end, timeZone) === day
  );
}
function rotationDailyScheduleFor(
  employee: EmployeeRow,
  day: string,
  timeZone = TZ,
): ScheduleResult {
  const p = rotationParams(employee, timeZone);
  if (!p)
    return { work: false, status: "INVALID" as const, start: null, end: null };
  const dayAnchor = localDateTimeUtc(
    day,
    employee.workStartTime || "09:00",
    timeZone,
  );
  const active = rotationScheduleAt(employee, dayAnchor, timeZone);
  if (!active.work || !active.start || !active.end) {
    if (
      active.status === "REST" &&
      active.start &&
      active.end &&
      dayKey(active.end, timeZone) === day
    )
      return {
        work: true,
        status: "WORK",
        start: active.start,
        end: active.end,
        dailyAttendanceStart: null,
        dailyAttendanceDeadline: null,
      };
    return {
      work: false,
      status: active.status,
      start: active.start,
      end: active.end,
      dailyAttendanceStart: null,
      dailyAttendanceDeadline: null,
    };
  }
  const configuredCheckpoint = localDateTimeUtc(
    day,
    employee.rotationDailyAttendanceTime || "12:00",
    timeZone,
  );
  const checkpoint = configuredCheckpoint;
  const grace = Math.min(
    180,
    Math.max(
      0,
      Math.floor(Number(employee.rotationDailyAttendanceGraceMinutes ?? 0)),
    ),
  );
  return {
    work: true,
    status: "WORK" as const,
    start: active.start,
    end: active.end,
    dailyAttendanceStart: checkpoint,
    dailyAttendanceDeadline: new Date(checkpoint.getTime() + grace * 60000),
  };
}
function scheduleFor(
  employee: EmployeeRow,
  day: string,
  timeZone = TZ,
): ScheduleResult {
  const kind = String(employee.scheduleType || "ADMIN")
    .trim()
    .toUpperCase();
  if (kind !== "ROTATION") {
    const startTime = String(employee.workStartTime || "").trim();
    const endTime = String(employee.workEndTime || "").trim();
    const validClockTime = (value: string) =>
      /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
    if (
      !validClockTime(startTime) ||
      !validClockTime(endTime) ||
      !isAdministrativeWorkDaysConfigurationValid(employee)
    )
      return { work: false, status: "INVALID" as const, start: null, end: null };
    const weekday = new Date(dayNumber(day) * DAY_MS).getUTCDay();
    if (!getAdministrativeWorkDays(employee).includes(weekday))
      return { work: false, status: "REST" as const, start: null, end: null };
    const start = localDateTimeUtc(day, startTime, timeZone);
    const rawEnd = localDateTimeUtc(day, endTime, timeZone);
    const end =
      rawEnd.getTime() <= start.getTime()
        ? localDateTimeUtc(addDays(day, 1), endTime, timeZone)
        : rawEnd;
    return { work: true, status: "WORK" as const, start, end };
  }
  if (Number(employee.rotationDailyAttendanceEnabled) === 1)
    return rotationDailyScheduleFor(employee, day, timeZone);
  const p = rotationParams(employee, timeZone);
  if (!p)
    return { work: false, status: "INVALID" as const, start: null, end: null };
  const dayAnchor = localDateTimeUtc(
    day,
    employee.workStartTime || "09:00",
    timeZone,
  );
  const scheduled = rotationScheduleAt(employee, dayAnchor, timeZone);
  if (
    !scheduled.work &&
    scheduled.status === "REST" &&
    scheduled.end &&
    dayKey(scheduled.end, timeZone) === day
  )
    return {
      work: true,
      status: "WORK" as const,
      start: scheduled.start,
      end: scheduled.end,
    };
  return scheduled;
}
function checkoutCutoff(
  employee: EmployeeRow,
  shift: { start: Date; end: Date },
  day: string,
  timeZone = TZ,
) {
  const kind = String(employee.scheduleType || "")
    .trim()
    .toUpperCase();
  if (kind === "ROTATION" && shift.end)
    return localDateTimeUtc(
      addDays(dayKey(shift.end, timeZone), 1),
      "00:00",
      timeZone,
    );
  return localDateTimeUtc(
    addDays(dayKey(shift.end, timeZone), 1),
    "00:00",
    timeZone,
  );
}
export async function handleDailyStatus(
  req: Request,
  env: Env,
  actor: any,
  persist = false,
  timezoneOverride?: string,
  asOfOverride?: Date,
) {
  if (req.method === "OPTIONS")
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== "GET") return json({ error: "الطريقة غير مدعومة" }, 405);
  if (
    !actor ||
    !["owner", "manager", "supervisor", "staff"].includes(String(actor.role))
  )
    return json({ error: "غير مصرح" }, 403);
  const configuredTimezone =
    timezoneOverride ||
    (await getConfiguredSystemTimeZone(
      env.DB,
      env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
    ));
  const evaluationTime = asOfOverride || new Date();
  const url = new URL(req.url);
  const requestedDay = String(url.searchParams.get("date") || "").trim();
  const hasRequestedDay = /^\d{4}-\d{2}-\d{2}$/.test(requestedDay);
  let timezone = configuredTimezone;
  // A date-only report needs one deterministic calendar zone. Resolve the
  // zone effective at UTC noon on that date (or at evaluation time for today)
  // so historical reports do not silently inherit today's system setting.
  // Explicit test/caller overrides remain authoritative.
  if (!timezoneOverride) {
    const isCurrentRequestedDay =
      hasRequestedDay && requestedDay === dayKey(evaluationTime, configuredTimezone);
    const timezoneReference =
      hasRequestedDay && !isCurrentRequestedDay
        ? new Date(`${requestedDay}T12:00:00.000Z`)
        : evaluationTime;
    try {
      const historicalZone = await resolveTimeZoneAt(
        env.DB,
        timezoneReference.toISOString(),
        configuredTimezone,
      );
      timezone = historicalZone.timezone;
    } catch {
      // Older isolated databases may not yet have the enterprise history table.
      timezone = configuredTimezone;
    }
  }
  const day = hasRequestedDay ? requestedDay : dayKey(evaluationTime, timezone);
  const nextDay = addDays(day, 1);
  const requestedEmployeeId = String(
    url.searchParams.get("employeeId") || "",
  ).trim();
  try {
    const resetCutoff = await env.DB.prepare(
      "SELECT value FROM settings WHERE key='operational.reset_from_day' LIMIT 1",
    ).first<{ value: string }>();
    if (resetCutoff?.value && day < String(resetCutoff.value).slice(0, 10)) {
      return json({
        attendanceDay: day, timezone, computedAt: evaluationTime.toISOString(),
        total: 0, counts: {}, rosterCounts: {}, employees: [], restEmployees: [],
      });
    }
    const employeeColumnRows = await env.DB.prepare(
      "PRAGMA table_info(employees)",
    ).all<{ name: string }>();
    const hasPhoneColumn = (employeeColumnRows.results || []).some(
      (column) => column.name === "phone",
    );
    const employeeQuery = await env.DB.prepare(
      `SELECT e.id,e.name,e.job_number AS jobNumber,
              ${hasPhoneColumn ? "e.phone" : "NULL"} AS phone,
              e.status,e.schedule_type AS scheduleType,
              e.work_start_time AS workStartTime,e.work_end_time AS workEndTime,
              e.work_days_json AS workDaysJson,e.rotation_start_date AS rotationStartDate,
              e.rotation_days_on AS rotationDaysOn,e.rotation_days_off AS rotationDaysOff,
              e.rotation_daily_attendance_enabled AS rotationDailyAttendanceEnabled,
              e.rotation_daily_attendance_time AS rotationDailyAttendanceTime,
              e.rotation_daily_attendance_grace_minutes AS rotationDailyAttendanceGraceMinutes,
              e.grace_period_minutes AS gracePeriodMinutes,e.is_vip AS isVip,
              e.auto_check_in AS autoCheckIn,e.auto_check_out AS autoCheckOut
         FROM employees e
        WHERE (? != 'staff' OR e.id=?)
          AND e.id=COALESCE(NULLIF(?, ''), e.id)
          AND (
            ? NOT IN ('manager', 'supervisor')
            OR EXISTS (
              SELECT 1
                FROM admin_accounts scoped_admin
               WHERE scoped_admin.id=?
                 AND scoped_admin.active=1
                 AND scoped_admin.organization_id IS NOT NULL
                 AND scoped_admin.organization_id=e.organization_id
                 AND (scoped_admin.branch_id IS NULL OR scoped_admin.branch_id=e.branch_id)
                 AND (scoped_admin.department_id IS NULL OR scoped_admin.department_id=e.department_id)
            )
          )
        ORDER BY e.name`,
    )
      .bind(
        String(actor.role),
        String(actor.id),
        requestedEmployeeId,
        String(actor.role),
        String(actor.id),
      )
      .all<EmployeeRow>();
    const requestQuery = await env.DB.prepare(
      `
        SELECT
          r.employee_id AS employeeId,
          r.type,
          r.status,
          r.start_date AS startDate,
          r.end_date AS endDate,
          r.created_at AS createdAt
        FROM requests AS r
        WHERE r.status IN ('approved', 'confirmed')
          AND r.type IN ('leave', 'permission')
          AND r.start_date IS NOT NULL
          AND r.start_date <= ?
          AND COALESCE(r.end_date, r.start_date) >= ?
          AND r.employee_id = COALESCE(NULLIF(?, ''), r.employee_id)
          AND NOT (
            r.type = 'permission'
            AND EXISTS (
              SELECT 1
              FROM request_time_intervals AS interval
              WHERE interval.request_id = r.id
            )
          )
        UNION ALL
        SELECT
          r.employee_id AS employeeId,
          r.type,
          r.status,
          r.start_date AS startDate,
          r.end_date AS endDate,
          r.created_at AS createdAt
        FROM requests AS r
        WHERE r.status IN ('approved', 'confirmed')
          AND r.type IN ('leave', 'permission')
          AND r.start_date IS NULL
          AND substr(r.created_at, 1, 10) = ?
          AND r.employee_id = COALESCE(NULLIF(?, ''), r.employee_id)
          AND NOT (
            r.type = 'permission'
            AND EXISTS (
              SELECT 1
              FROM request_time_intervals AS interval
              WHERE interval.request_id = r.id
            )
          )
      `,
    )
      .bind(day, day, requestedEmployeeId, day, requestedEmployeeId)
      .all<{
        employeeId: string;
        type: string;
        status: string;
        startDate: string | null;
        endDate: string | null;
        createdAt: string;
      }>();
    const permissionIntervalQuery = await env.DB.prepare(
      `
        SELECT
          interval.employee_id AS employeeId,
          interval.start_at AS startAt,
          interval.end_at AS endAt
        FROM request_time_intervals AS interval
        INNER JOIN requests AS request ON request.id = interval.request_id
        WHERE request.type = 'permission'
          AND request.status IN ('approved', 'confirmed')
          AND interval.start_at < ?
          AND interval.end_at > ?
          AND interval.employee_id = COALESCE(NULLIF(?, ''), interval.employee_id)
      `,
    )
      .bind(
        localDateTimeUtc(addDays(day, 8), "00:00", timezone).toISOString(),
        localDateTimeUtc(addDays(day, -8), "00:00", timezone).toISOString(),
        requestedEmployeeId,
      )
      .all<{
        employeeId: string;
        startAt: string;
        endAt: string;
      }>();
    // HR leave requests are stored separately from legacy employee requests.
    // Read only full-day leave here; hourly leave requires interval-aware shift
    // evaluation and must not suppress the employee's entire attendance day.
    const hrLeaveTablesResult = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('hr_leave_requests', 'hr_leave_types')",
    ).all<{ name: string }>();
    const hrLeaveTables = new Set(
      (hrLeaveTablesResult.results || []).map((row) => row.name),
    );
    let hrLeaveRequests: Array<{
      employeeId: string;
      type: "leave";
      status: string;
      startDate: string;
      endDate: string;
      createdAt: string;
    }> = [];
    let hourlyLeaveIntervals: Array<{
      employeeId: string;
      startAt: string;
      endAt: string;
    }> = [];

    if (
      hrLeaveTables.has("hr_leave_requests") &&
      hrLeaveTables.has("hr_leave_types")
    ) {
      const leaveColumnsResult = await env.DB.prepare(
        "PRAGMA table_info(hr_leave_requests)",
      ).all<{ name: string }>();
      const leaveColumns = new Set(
        (leaveColumnsResult.results || []).map((column) => column.name),
      );
      const completionPredicate = buildHrLeaveCompletionPredicate(
        leaveColumns,
        "r",
      );
      const hrRows = await env.DB.prepare(
        `
          SELECT
            r.employee_id AS employeeId,
            r.status,
            r.start_at AS startAt,
            COALESCE(r.effective_end_at, r.end_at) AS endAt,
            r.created_at AS createdAt
          FROM hr_leave_requests AS r
          INNER JOIN hr_leave_types AS t ON t.id = r.leave_type_id
          WHERE ${completionPredicate}
            AND t.unit = 'day'
            AND r.start_at < ?
            AND COALESCE(r.effective_end_at, r.end_at) > ?
            AND r.employee_id = COALESCE(NULLIF(?, ''), r.employee_id)
        `,
      )
        .bind(
          localDateTimeUtc(nextDay, "00:00", timezone).toISOString(),
          localDateTimeUtc(day, "00:00", timezone).toISOString(),
          requestedEmployeeId,
        )
        .all<{
          employeeId: string;
          status: string;
          startAt: string;
          endAt: string;
          createdAt: string;
        }>();

      hrLeaveRequests = (hrRows.results || []).map((row) => ({
        employeeId: String(row.employeeId),
        type: "leave",
        status: String(row.status),
        startDate: dayKey(new Date(row.startAt), timezone),
        endDate: dayKey(new Date(row.endAt), timezone),
        createdAt: String(row.createdAt),
      }));
      const hourlyRows = await env.DB.prepare(
        `
          SELECT
            r.employee_id AS employeeId,
            r.start_at AS startAt,
            COALESCE(r.effective_end_at, r.end_at) AS endAt
          FROM hr_leave_requests AS r
          INNER JOIN hr_leave_types AS t ON t.id = r.leave_type_id
          WHERE ${completionPredicate}
            AND t.unit = 'hour'
            AND r.start_at < ?
            AND COALESCE(r.effective_end_at, r.end_at) > ?
            AND r.employee_id = COALESCE(NULLIF(?, ''), r.employee_id)
        `,
      )
        .bind(
          localDateTimeUtc(addDays(day, 8), "00:00", timezone).toISOString(),
          localDateTimeUtc(addDays(day, -8), "00:00", timezone).toISOString(),
          requestedEmployeeId,
        )
        .all<{
          employeeId: string;
          startAt: string;
          endAt: string;
        }>();
      hourlyLeaveIntervals = (hourlyRows.results || []).map((row) => ({
        employeeId: String(row.employeeId),
        startAt: String(row.startAt),
        endAt: String(row.endAt),
      }));
    }
    const now = evaluationTime,
      today = dayKey(now, timezone),
      escapeCutoff =
        day === today ? now : localDateTimeUtc(nextDay, "00:00", timezone);
    const escapeQuery = requestedEmployeeId
      ? await env.DB.prepare(
          "SELECT employee_id AS employeeId,status,timestamp FROM escape_events WHERE employee_id=? AND timestamp<? ORDER BY timestamp DESC LIMIT 1",
        )
          .bind(requestedEmployeeId, escapeCutoff.toISOString())
          .all<any>()
      : await env.DB.prepare(
          "SELECT event.employee_id AS employeeId,event.status,event.timestamp FROM escape_events event INNER JOIN (SELECT employee_id,MAX(timestamp) AS latestTimestamp FROM escape_events WHERE timestamp<? GROUP BY employee_id) latest ON latest.employee_id=event.employee_id AND latest.latestTimestamp=event.timestamp ORDER BY event.timestamp DESC",
        )
          .bind(escapeCutoff.toISOString())
          .all<any>();
    const latestEscapeByEmployee = new Map<string, any>();
    for (const row of escapeQuery.results || []) {
      const id = String(row.employeeId || "");
      if (id && !latestEscapeByEmployee.has(id))
        latestEscapeByEmployee.set(id, row);
    }
    const currentEmployees = employeeQuery.results || [];
    const employeeIds = currentEmployees.map((employee) => String(employee.id));
    const lifecycleByEmployee = new Map<string, Array<{
      id: string;
      eventType: string;
      effectiveDate: string;
      dataJson: string;
      createdAt: string;
    }>>();
    const lifecycleTable = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='employee_lifecycle_events' LIMIT 1",
    ).first<{ name: string }>();
    for (let offset = 0; lifecycleTable && offset < employeeIds.length; offset += 80) {
      const chunk = employeeIds.slice(offset, offset + 80);
      if (!chunk.length) continue;
      const placeholders = chunk.map(() => "?").join(",");
      const lifecycleRows = await env.DB.prepare(
        `SELECT id,employee_id AS employeeId,event_type AS eventType,
                effective_date AS effectiveDate,data_json AS dataJson,created_at AS createdAt
           FROM employee_lifecycle_events
          WHERE employee_id IN (${placeholders})
            AND effective_date<=?
          ORDER BY employee_id ASC,effective_date ASC,created_at ASC,id ASC`,
      ).bind(...chunk, dayKey(evaluationTime, timezone)).all<{
        id: string;
        employeeId: string;
        eventType: string;
        effectiveDate: string;
        dataJson: string;
        createdAt: string;
      }>();
      for (const row of lifecycleRows.results || []) {
        const id = String(row.employeeId);
        const events = lifecycleByEmployee.get(id) || [];
        events.push(row);
        lifecycleByEmployee.set(id, events);
      }
    }
    const attendanceOnDayRows = await env.DB.prepare(
      `SELECT DISTINCT employee_id AS employeeId
         FROM attendance
        WHERE timestamp>=? AND timestamp<?
          AND employee_id=COALESCE(NULLIF(?, ''), employee_id)`,
    ).bind(
      localDateTimeUtc(day, "00:00", timezone).toISOString(),
      localDateTimeUtc(nextDay, "00:00", timezone).toISOString(),
      requestedEmployeeId,
    ).all<{ employeeId: string }>();
    const attendanceOnDay = new Set(
      (attendanceOnDayRows.results || []).map((row) => String(row.employeeId)),
    );
    // Immutable enterprise CHECK_IN/CHECK_OUT events are also evidence that
    // an employee was present on a historical day, even when the legacy
    // attendance compatibility table has no corresponding row.
    const rawEventsTable = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='raw_time_events' LIMIT 1",
    ).first<{ name: string }>();
    if (rawEventsTable) {
      const rangeStart = new Date(
        localDateTimeUtc(day, "00:00", timezone).getTime() - 24 * 60 * 60 * 1000,
      ).toISOString();
      const rangeEnd = new Date(
        localDateTimeUtc(nextDay, "00:00", timezone).getTime() + 24 * 60 * 60 * 1000,
      ).toISOString();
      const rawAttendanceRows = await env.DB.prepare(
        `SELECT employee_id AS employeeId,occurred_at AS occurredAt,timezone
           FROM raw_time_events
          WHERE occurred_at>=? AND occurred_at<?
            AND event_type IN ('CHECK_IN','CHECK_OUT')
            AND employee_id=COALESCE(NULLIF(?, ''), employee_id)`,
      ).bind(rangeStart, rangeEnd, requestedEmployeeId).all<{
        employeeId: string;
        occurredAt: string;
        timezone: string;
      }>();
      for (const row of rawAttendanceRows.results || []) {
        const timestamp = new Date(String(row.occurredAt || ""));
        if (
          Number.isFinite(timestamp.getTime()) &&
          dayKey(timestamp, String(row.timezone || timezone)) === day
        ) {
          attendanceOnDay.add(String(row.employeeId));
        }
      }
    }
    const scheduleTable = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='schedule_assignments' LIMIT 1",
    ).first<{ name: string }>();
    const scheduleRows = scheduleTable
      ? await env.DB.prepare(
          `SELECT employee_id AS employeeId,schedule_json AS scheduleJson
             FROM schedule_assignments
            WHERE effective_from<=?
              AND (effective_to IS NULL OR effective_to>=?)
              AND employee_id=COALESCE(NULLIF(?, ''), employee_id)
            ORDER BY employee_id ASC,effective_from DESC`,
        ).bind(day, day, requestedEmployeeId).all<{
          employeeId: string;
          scheduleJson: string;
        }>()
      : { results: [] as Array<{ employeeId: string; scheduleJson: string }> };
    const historicalScheduleByEmployee = new Map<string, string>();
    for (const row of scheduleRows.results || []) {
      const id = String(row.employeeId || "");
      if (id && !historicalScheduleByEmployee.has(id)) {
        historicalScheduleByEmployee.set(id, String(row.scheduleJson || ""));
      }
    }
    const employees = currentEmployees
      .map((employee) => {
        const id = String(employee.id);
        const fallbackStatus = String(employee.status || "").toLowerCase() === "inactive" ||
          String(employee.status || "").toLowerCase() === "terminated"
          ? "terminated"
          : String(employee.status || "").toLowerCase() === "suspended"
            ? "suspended"
            : "active";
        const status = resolveEmployeeStatusOnDay(
          lifecycleByEmployee.get(id) || [],
          day,
          fallbackStatus,
          dayKey(evaluationTime, timezone),
        );
        const scheduleJson = historicalScheduleByEmployee.get(id);
        const scheduleCandidate = scheduleJson
          ? applyHistoricalScheduleAssignment(employee, scheduleJson)
          : employee;
        const hasValidScheduleHistory = Boolean(scheduleJson) &&
          scheduleCandidate !== employee;
        const scheduleHistoryQuality = hasValidScheduleHistory
          ? "effective-dated" as const
          : !scheduleJson && day === dayKey(evaluationTime, timezone)
            ? "current-day" as const
            : "unverified" as const;
        const scheduledEmployee = scheduleHistoryQuality === "unverified"
          ? {
              ...employee,
              scheduleType: "UNVERIFIED",
              workStartTime: null,
              workEndTime: null,
              workDaysJson: "[]",
            }
          : scheduleCandidate;
        const historicalIdentity = reconstructEmployeeIdentityOnDay(
          scheduledEmployee,
          lifecycleByEmployee.get(id) || [],
          day,
          dayKey(evaluationTime, timezone),
        );
        return { ...historicalIdentity, status, scheduleHistoryQuality };
      })
      .filter((employee) =>
        employee.status === "active" || attendanceOnDay.has(String(employee.id)),
      );
    const requests = [...(requestQuery.results || []), ...hrLeaveRequests];
    const permissionIntervalsByEmployee = new Map<
      string,
      ApprovedPermissionInterval[]
    >();
    for (const row of permissionIntervalQuery.results || []) {
      const employeeId = String(row.employeeId || "");
      if (!employeeId) continue;
      const intervals = permissionIntervalsByEmployee.get(employeeId) || [];
      intervals.push({ startAt: String(row.startAt), endAt: String(row.endAt) });
      permissionIntervalsByEmployee.set(employeeId, intervals);
    }
    const hourlyLeaveIntervalsByEmployee = new Map<
      string,
      ApprovedPermissionInterval[]
    >();
    for (const row of hourlyLeaveIntervals) {
      const employeeId = String(row.employeeId || "");
      if (!employeeId) continue;
      const intervals = hourlyLeaveIntervalsByEmployee.get(employeeId) || [];
      intervals.push({ startAt: row.startAt, endAt: row.endAt });
      hourlyLeaveIntervalsByEmployee.set(employeeId, intervals);
    }
    const holidaySettings = await env.DB.prepare(
      "SELECT key,value FROM settings WHERE key='holidayCountry'",
    ).all<{ key: string; value: string }>();
    const holidayCountry = holidaySettings.results?.[0]?.value
      ? (() => {
          try {
            return JSON.parse(holidaySettings.results[0].value);
          } catch {
            return holidaySettings.results[0].value;
          }
        })()
      : "";
    const localHolidayName = holidayCountry
      ? await holidayNameFromLocalCalendar(env.DB, day, String(holidayCountry))
      : null;
    const publicHolidayName =
      localHolidayName ||
      publicHolidayForDay(day, String(holidayCountry || ""));
    const scopedEmployees = employees.filter((employee) =>
      isRotationVisibleDay(employee, day, timezone, now),
    );
    const requestActive = (r: any) => {
      const start = String(r.startDate || r.createdAt || "").slice(0, 10);
      const end = String(r.endDate || r.startDate || r.createdAt || "").slice(
        0,
        10,
      );
      return start <= day && day <= end;
    };
    const leaveIds = new Set(
      requests
        .filter(
          (r: any) =>
            String(r.type).toLowerCase() === "leave" && requestActive(r),
        )
        .map((r: any) => String(r.employeeId)),
    );
    const permissionIds = new Set(
      requests
        .filter(
          (r: any) =>
            String(r.type).toLowerCase() === "permission" && requestActive(r),
        )
        .map((r: any) => String(r.employeeId)),
    );
    const maxRotationOn = Math.max(
      1,
      ...employees.map((e: any) =>
        String(e.scheduleType || "")
          .trim()
          .toUpperCase() === "ROTATION"
          ? Math.max(1, Math.floor(Number(e.rotationDaysOn ?? 4)))
          : 1,
      ),
    );
    const historicalFrom = localDateTimeUtc(
      addDays(day, -Math.max(1, maxRotationOn - 1)),
      "00:00",
      timezone,
    ).toISOString();
    const historicalTo = localDateTimeUtc(
      addDays(day, Math.max(2, maxRotationOn + 1)),
      "00:00",
      timezone,
    ).toISOString();
    const historical = await env.DB.prepare(
      "SELECT employee_id AS employeeId,type,timestamp FROM attendance WHERE timestamp>=? AND timestamp<? AND employee_id=COALESCE(NULLIF(?, ''), employee_id) ORDER BY timestamp ASC",
    )
      .bind(historicalFrom, historicalTo, requestedEmployeeId)
      .all<any>();
    const historicalByEmployee = new Map<string, any[]>();
    for (const row of historical.results || []) {
      const id = String(row.employeeId || "");
      if (id) {
        const list = historicalByEmployee.get(id) || [];
        list.push(row);
        historicalByEmployee.set(id, list);
      }
    }
    const reportEmployees = scopedEmployees.filter((employee) => {
      if (employee.scheduleHistoryQuality === "unverified") return true;
      const currentSchedule = scheduleFor(employee, day, timezone);
      if (currentSchedule.work) return true;
      if (String(employee.scheduleType || "").toUpperCase() !== "ROTATION") {
        const previousSchedule = scheduleFor(employee, addDays(day, -1), timezone);
        if (
          previousSchedule.work &&
          previousSchedule.end &&
          dayKey(previousSchedule.end, timezone) === day
        )
          return true;
      }
      const events = historicalByEmployee.get(String(employee.id)) || [];
      return events.some((event: any) => {
        const timestamp = Date.parse(String(event.timestamp));
        return (
          Number.isFinite(timestamp) &&
          dayKey(new Date(timestamp), timezone) === day &&
          (String(event.type) === "check-in" ||
            String(event.type) === "check-out")
        );
      });
    });
    const result = reportEmployees.map((employee) => {
      const id = String(employee.id),
        isRotation =
          String(employee.scheduleType || "")
            .trim()
            .toUpperCase() === "ROTATION",
        dailyRotationAttendance =
          isRotation && Number(employee.rotationDailyAttendanceEnabled) === 1;
      let schedule = scheduleFor(employee, day, timezone);
      if (
        !isRotation &&
        !schedule.work
      ) {
        const previousDay = addDays(day, -1);
        const previousSchedule = scheduleFor(employee, previousDay, timezone);
        if (
          previousSchedule.work &&
          previousSchedule.start &&
          previousSchedule.end &&
          dayKey(previousSchedule.end, timezone) === day
        ) {
          schedule = previousSchedule;
        }
      }
      const rows = historicalByEmployee.get(id) || [];
      let checkIn = null;
      let checkOut = null;
      let periodCheckIn = null;
      if (isRotation) {
        const periodStart = schedule.start;
        const periodEnd = schedule.end;
        if (schedule.work && periodStart && periodEnd) {
          const periodAttendanceStart = dailyRotationAttendance
            ? localDateTimeUtc(dayKey(periodStart, timezone), "00:00", timezone)
            : periodStart;
          const periodEvents = (historicalByEmployee.get(id) || []).filter(
            (r: any) => {
              const ts = Date.parse(String(r.timestamp));
              return (
                Number.isFinite(ts) &&
                ts >= periodAttendanceStart.getTime() &&
                ts < periodEnd.getTime()
              );
            },
          );
          periodCheckIn =
            periodEvents.find((r: any) => String(r.type) === "check-in") ||
            null;
          if (
            dailyRotationAttendance &&
            schedule.dailyAttendanceStart &&
            schedule.dailyAttendanceDeadline
          ) {
            const checkpointStart = schedule.dailyAttendanceStart.getTime();
            const checkInDayEnd = localDateTimeUtc(
              addDays(day, 1),
              "00:00",
              timezone,
            ).getTime();
            checkIn =
              periodEvents.find((r: any) => {
                const ts = Date.parse(String(r.timestamp));
                return (
                  String(r.type) === "check-in" &&
                  ts >= checkpointStart &&
                  ts < checkInDayEnd
                );
              }) || null;
          }
          const checkoutCutoffAt = checkoutCutoff(
            employee,
            { start: periodStart, end: periodEnd },
            day,
            timezone,
          ).getTime();
          const checkoutEvents = (historicalByEmployee.get(id) || []).filter(
            (r: any) => {
              const ts = Date.parse(String(r.timestamp));
              return (
                Number.isFinite(ts) &&
                ts >= periodAttendanceStart.getTime() &&
                ts < checkoutCutoffAt
              );
            },
          );
          checkOut =
            [...checkoutEvents]
              .reverse()
              .find((r: any) => String(r.type) === "check-out") || null;
          if (dayKey(periodEnd, timezone) !== day) checkOut = null;
          if (!dailyRotationAttendance)
            checkIn =
              dayKey(periodStart, timezone) === day ? periodCheckIn : null;
        }
      } else {
        const checkInRows =
          schedule.work && schedule.start
            ? rows.filter((r: any) => {
                const ts = Date.parse(String(r.timestamp));
                return (
                  Number.isFinite(ts) &&
                  ts >= schedule.start!.getTime() &&
                  ts <
                    localDateTimeUtc(
                      addDays(day, 1),
                      "00:00",
                      timezone,
                    ).getTime()
                );
              })
            : [];
        const checkoutCutoffAt =
          schedule.work && schedule.start && schedule.end
            ? checkoutCutoff(
                employee,
                { start: schedule.start, end: schedule.end },
                day,
                timezone,
              ).getTime()
            : 0;
        const scopedRows =
          schedule.work && schedule.start && schedule.end
            ? rows.filter((r: any) => {
                const ts = Date.parse(String(r.timestamp));
                return (
                  Number.isFinite(ts) &&
                  ts >= schedule.start!.getTime() &&
                  ts < checkoutCutoffAt
                );
              })
            : [];
        checkIn =
          checkInRows.find((r) => String(r.type) === "check-in") || null;
        checkOut =
          [...scopedRows]
            .reverse()
            .find((r: any) => String(r.type) === "check-out") || null;
      }
      const dayActivity = rows.filter((row: any) => {
        const timestamp = Date.parse(String(row.timestamp));
        return (
          Number.isFinite(timestamp) &&
          dayKey(new Date(timestamp), timezone) === day
        );
      });
      if (!checkIn)
        checkIn = dayActivity.find((row: any) => String(row.type) === "check-in") || null;
      if (!checkOut)
        checkOut =
          [...dayActivity]
            .reverse()
            .find((row: any) => String(row.type) === "check-out") || null;
      const permissionWindowStart = dailyRotationAttendance
        ? schedule.dailyAttendanceStart
        : schedule.start;
      const permissionWindowEnd = dailyRotationAttendance
        ? schedule.dailyAttendanceDeadline
        : schedule.end;
      const permissionCheckInAt =
        isRotation && !dailyRotationAttendance
          ? periodCheckIn?.timestamp || null
          : checkIn?.timestamp || null;
      const employeePermissionIntervals =
        permissionIntervalsByEmployee.get(id) || [];
      const employeeHourlyLeaveIntervals =
        hourlyLeaveIntervalsByEmployee.get(id) || [];
      const permissionAdjustment = calculatePermissionShiftAdjustment(
        permissionWindowStart,
        permissionWindowEnd,
        employeePermissionIntervals,
      );
      const hourlyLeaveAdjustment = calculatePermissionShiftAdjustment(
        permissionWindowStart,
        permissionWindowEnd,
        employeeHourlyLeaveIntervals,
      );
      const totalExcusedAdjustment = calculatePermissionShiftAdjustment(
        permissionWindowStart,
        permissionWindowEnd,
        [
          ...employeePermissionIntervals,
          ...employeeHourlyLeaveIntervals,
        ],
        permissionCheckInAt,
        checkOut?.timestamp || null,
      );
      const fullShiftPermission = permissionAdjustment.fullyCovered;
      const fullShiftHourlyLeave = hourlyLeaveAdjustment.fullyCovered;
      const fullShiftExcused = totalExcusedAdjustment.fullyCovered;
      const hasHourlyLeaveCoverage = hourlyLeaveAdjustment.coveredMinutes > 0;
      const effectiveAttendanceStart =
        totalExcusedAdjustment.effectiveStart || permissionWindowStart;
      const effectiveAttendanceEnd =
        totalExcusedAdjustment.effectiveEnd || permissionWindowEnd;
      const grace = Number.isFinite(Number(employee.gracePeriodMinutes))
        ? Math.max(0, Number(employee.gracePeriodMinutes))
        : 10;
      const dailyAttendanceGrace =
        schedule.dailyAttendanceStart && schedule.dailyAttendanceDeadline
          ? Math.max(
              0,
              schedule.dailyAttendanceDeadline.getTime() -
                schedule.dailyAttendanceStart.getTime(),
            )
          : 0;
      const adjustedDailyAttendanceDeadline =
        dailyRotationAttendance &&
        schedule.dailyAttendanceStart &&
        schedule.dailyAttendanceDeadline &&
        effectiveAttendanceStart &&
        effectiveAttendanceStart.getTime() >
          schedule.dailyAttendanceStart.getTime()
          ? new Date(
              effectiveAttendanceStart.getTime() + dailyAttendanceGrace,
            )
          : schedule.dailyAttendanceDeadline;
      const lateDeadline = dailyRotationAttendance
        ? adjustedDailyAttendanceDeadline?.getTime()
        : effectiveAttendanceStart
          ? effectiveAttendanceStart.getTime() + grace * 60000
          : undefined;
      const permissionAdjustedNoCheckInDeadline =
        !dailyRotationAttendance &&
        schedule.start &&
        effectiveAttendanceStart &&
        effectiveAttendanceStart.getTime() > schedule.start.getTime()
          ? effectiveAttendanceStart.getTime() + grace * 60000
          : schedule.start?.getTime();
      const isScheduledVip =
        Number(employee.isVip) === 1 &&
        schedule.work &&
        !leaveIds.has(id) &&
        !permissionIds.has(id) &&
        !fullShiftExcused;
      // Official holidays apply only to administrative schedules. Rotation employees
      // keep their planned on/off cycle even when a date is a public holiday.
      const isAdminHoliday =
        !isRotation && schedule.work && Boolean(publicHolidayName);
      const latestEscape = latestEscapeByEmployee.get(id);
      let status: Status;
      if (
        latestEscape &&
        String(latestEscape.status || "")
          .trim()
          .toLowerCase() === "escaped"
      )
        status = "ESCAPED";
      else if (isAdminHoliday) status = "HOLIDAY";
      else if (schedule.status === "REST") status = "REST";
      else if (schedule.status === "NOT_STARTED") status = "NOT_STARTED";
      else if (schedule.status === "INVALID") status = "INVALID";
      else if (
        leaveIds.has(id) ||
        fullShiftHourlyLeave ||
        (fullShiftExcused && hasHourlyLeaveCoverage)
      )
        status = "LEAVE";
      else if (permissionIds.has(id) || fullShiftPermission || fullShiftExcused)
        status = "PERMISSION";
      else if (
        checkIn ||
        (isRotation && !dailyRotationAttendance && periodCheckIn)
      ) {
        const arrivalAt =
          checkIn?.timestamp ||
          (isRotation &&
          !dailyRotationAttendance &&
          schedule.start &&
          dayKey(schedule.start, timezone) === day
            ? periodCheckIn?.timestamp
            : null);
        const arrivalStatus =
          lateDeadline !== undefined &&
          arrivalAt &&
          Date.parse(String(arrivalAt)) > lateDeadline
            ? "LATE"
            : "PRESENT";

        // A recorded check-in means the employee remains PRESENT/LATE.
        // Missing checkout is an observation attached to the note column,
        // not a replacement attendance status.
        status = arrivalStatus;
      } else if (isScheduledVip) status = "PRESENT";
      else if (
        isRotation &&
        dailyRotationAttendance &&
        schedule.work &&
        schedule.dailyAttendanceStart &&
        schedule.dailyAttendanceDeadline &&
        adjustedDailyAttendanceDeadline &&
        now.getTime() <= adjustedDailyAttendanceDeadline.getTime()
      )
        status = "NOT_STARTED";
      else if (
        isRotation &&
        dailyRotationAttendance &&
        schedule.work &&
        schedule.dailyAttendanceDeadline &&
        adjustedDailyAttendanceDeadline &&
        now.getTime() > adjustedDailyAttendanceDeadline.getTime()
      )
        status = "ABSENT";
      else if (
        isRotation &&
        dailyRotationAttendance &&
        schedule.work &&
        schedule.end &&
        dayKey(schedule.end, timezone) === day &&
        periodCheckIn
      )
        status = "PRESENT";
      else if (
        day >= today &&
        schedule.start &&
        now.getTime() <
          (permissionAdjustedNoCheckInDeadline ?? schedule.start.getTime())
      )
        status = "NOT_STARTED";
      else if (!schedule.work) status = "REST";
      else status = "ABSENT";
      if (!schedule.work && (checkIn || checkOut)) status = "PRESENT";
      const vipCheckIn =
        isScheduledVip && !checkIn
          ? isRotation &&
            schedule.start &&
            dayKey(schedule.start, timezone) !== day
            ? null
            : (dailyRotationAttendance
                ? schedule.start
                : effectiveAttendanceStart || schedule.start
              )?.toISOString() || null
          : checkIn?.timestamp || null;
      const vipCheckOut =
        isScheduledVip &&
        !checkOut &&
        schedule.end &&
        (isRotation
          ? dayKey(schedule.end, timezone) === day &&
            now.getTime() >= schedule.end.getTime()
          : day < today ||
            (day === today && now.getTime() >= schedule.end.getTime()))
          ? (dailyRotationAttendance
              ? schedule.end
              : effectiveAttendanceEnd || schedule.end
            ).toISOString()
          : checkOut?.timestamp || null;
      const centralCheckInAt = vipCheckIn;
      const centralCheckOutAt = vipCheckOut;
      const rotationStartDay =
        isRotation &&
        !!schedule.start &&
        dayKey(schedule.start, timezone) === day;
      const rotationEndDay =
        isRotation && !!schedule.end && dayKey(schedule.end, timezone) === day;
      const rotationPeriodCheckInAt =
        isRotation && periodCheckIn
          ? String(periodCheckIn.timestamp || "") || null
          : isRotation && isScheduledVip
            ? schedule.start?.toISOString() || null
            : null;
      const rawWorkedMinutes = dailyRotationAttendance
        ? null
        : isRotation
          ? rotationEndDay && centralCheckOutAt
            ? minutesBetween(rotationPeriodCheckInAt, centralCheckOutAt)
            : null
          : minutesBetween(centralCheckInAt, centralCheckOutAt);
      const workedMinutes =
        rawWorkedMinutes === null
          ? null
          : Math.max(
              0,
              rawWorkedMinutes - totalExcusedAdjustment.excusedWorkedMinutes,
            );
      const rawExpectedMinutes = dailyRotationAttendance
        ? 0
        : isRotation
          ? rotationStartDay
            ? minutesBetween(
                schedule.start?.toISOString() || null,
                schedule.end?.toISOString() || null,
              )
            : 0
          : minutesBetween(
              schedule.start?.toISOString() || null,
              schedule.end?.toISOString() || null,
            );
      const expectedMinutes =
        rawExpectedMinutes === null
          ? null
          : Math.max(0, rawExpectedMinutes - totalExcusedAdjustment.coveredMinutes);
      const lateMinutes = dailyRotationAttendance
        ? status === "LATE" && schedule.dailyAttendanceStart && centralCheckInAt
          ? Math.max(
              0,
              minutesBetween(
                (effectiveAttendanceStart || schedule.dailyAttendanceStart).toISOString(),
                centralCheckInAt,
              ) || 0,
            )
          : 0
        : status === "LATE" && schedule.start && centralCheckInAt
          ? Math.max(
              0,
              minutesBetween(
                (effectiveAttendanceStart || schedule.start).toISOString(),
                centralCheckInAt,
              ) ||
                0,
            )
          : 0;
      const earlyLeaveMinutes = dailyRotationAttendance
        ? 0
        : schedule.end && centralCheckOutAt && (!isRotation || rotationEndDay)
          ? Math.max(
              0,
              minutesBetween(
                centralCheckOutAt,
                (effectiveAttendanceEnd || schedule.end).toISOString(),
              ) ||
                0,
            )
          : 0;
      const overtimeMinutes = dailyRotationAttendance
        ? 0
        : schedule.end && centralCheckOutAt && (!isRotation || rotationEndDay)
          ? Math.max(
              0,
              minutesBetween(schedule.end.toISOString(), centralCheckOutAt) ||
                0,
            )
          : 0;
      const hasShiftCheckIn = isRotation
        ? !!periodCheckIn || isScheduledVip
        : !!centralCheckInAt;
      const shiftEnded = isRotation
        ? hasShiftCheckIn &&
          !centralCheckOutAt &&
          rotationEndDay &&
          !!schedule.end &&
          now.getTime() >= schedule.end.getTime()
        : hasShiftCheckIn &&
          !centralCheckOutAt &&
          !!schedule.end &&
          (day < today ||
            (day === today && now.getTime() >= schedule.end.getTime()));
      const exceptionCode =
        centralCheckOutAt && !hasShiftCheckIn
          ? "CHECKOUT_WITHOUT_CHECKIN"
          : shiftEnded && (status === "PRESENT" || status === "LATE")
            ? "MISSING_CHECKOUT"
            : status === "ABSENT"
              ? "ABSENT_NO_APPROVED_REASON"
              : lateMinutes
                ? "LATE_ARRIVAL"
                : earlyLeaveMinutes
                  ? "EARLY_LEAVE"
                  : overtimeMinutes
                    ? "OVERTIME"
                    : null;

      // Legacy open metric is derived from the exception layer, never from the primary status.
      const open = exceptionCode === "MISSING_CHECKOUT" ? 1 : 0;
      const notes =
        publicHolidayName && status === "HOLIDAY"
          ? publicHolidayName
          : status === "LATE" && lateMinutes > 0
            ? lateNote(lateMinutes)
            : dailyRotationAttendance &&
                status === "ABSENT" &&
                schedule.dailyAttendanceDeadline &&
                now.getTime() > schedule.dailyAttendanceDeadline.getTime()
              ? "لم يسجل حضور لهذا اليوم"
              : shiftEnded
                ? "لم يسجل انصراف"
                : isScheduledVip && centralCheckOutAt && !checkOut
                  ? "انصراف تلقائي محتسب حسب نهاية الدوام"
                : isRotation &&
                    rotationEndDay &&
                    schedule.end &&
                    now.getTime() >= schedule.end.getTime() &&
                    checkOut
                  ? "انتهت المناوبة · سُجل الانصراف"
                  : isRotation && hasShiftCheckIn
                    ? "حضور مستمر حتى نهاية المناوبة"
                    : exceptionCode === "MISSING_CHECKOUT"
                      ? "لم يسجل انصراف"
                      : "";
      return {
        attendanceDay: day,
        employeeId: id,
        employeeName: String(employee.name || ""),
        jobNumber: String(employee.jobNumber || ""),
        status,
        statusLabel: statusLabel(status),
        scheduleType: String(employee.scheduleType || "ADMIN").toUpperCase(),
        scheduleHistoryQuality: employee.scheduleHistoryQuality || "current-day",
        nameHistoryQuality: employee.nameHistoryQuality || "current-day",
        jobNumberHistoryQuality: employee.jobNumberHistoryQuality || "current-day",
        phone: String(employee.phone || ""),
        phoneHistoryQuality: employee.phoneHistoryQuality || "current-day",
        checkInAt: centralCheckInAt,
        checkOutAt: centralCheckOutAt,
        rotationPeriodCheckInAt,
        scheduledStart: schedule.start?.toISOString() || null,
        scheduledEnd: schedule.end?.toISOString() || null,
        rotationDailyAttendanceEnabled: dailyRotationAttendance,
        rotationDailyAttendanceTime: dailyRotationAttendance
          ? employee.rotationDailyAttendanceTime || null
          : null,
        workedMinutes,
        expectedMinutes,
        permissionMinutes: permissionAdjustment.coveredMinutes,
        hourlyLeaveMinutes: hourlyLeaveAdjustment.coveredMinutes,
        approvedExcusedMinutes: totalExcusedAdjustment.coveredMinutes,
        lateMinutes,
        earlyLeaveMinutes,
        overtimeMinutes,
        open,
        exceptionCode,
        notes,
      };
    });
    // REST is intentionally excluded from the report rows, but the manager
    // dashboard still needs an authoritative roster for employees whose
    // schedule is a genuine rest day. Derive it from the same schedule engine
    // and the same timezone, rather than asking consumers to infer it from
    // report rows that have already filtered REST out.
    const restEmployees = employees
      .map((employee) => {
        const schedule = scheduleFor(employee, day, timezone);
        if (schedule.status !== "REST") return null;

        // An administrative overnight shift belongs to the previous workday;
        // do not misclassify its calendar end as a rest day.
        if (!schedule.work) {
          const previousSchedule = scheduleFor(employee, addDays(day, -1), timezone);
          if (
            previousSchedule.work &&
            previousSchedule.end &&
            dayKey(previousSchedule.end, timezone) === day
          )
            return null;
        }

        return {
          attendanceDay: day,
          employeeId: String(employee.id),
          employeeName: String(employee.name || ""),
          jobNumber: String(employee.jobNumber || ""),
          status: "REST" as const,
          statusLabel: statusLabel("REST"),
          scheduleType: String(employee.scheduleType || "ADMIN").toUpperCase(),
          checkInAt: null,
          checkOutAt: null,
          rotationPeriodCheckInAt: null,
          scheduledStart: schedule.start?.toISOString() || null,
          scheduledEnd: schedule.end?.toISOString() || null,
          rotationDailyAttendanceEnabled: false,
          rotationDailyAttendanceTime: null,
          workedMinutes: null,
          expectedMinutes: 0,
          permissionMinutes: 0,
          hourlyLeaveMinutes: 0,
          approvedExcusedMinutes: 0,
          lateMinutes: 0,
          earlyLeaveMinutes: 0,
          overtimeMinutes: 0,
          open: false,
          exceptionCode: null,
          notes: "يوم راحة مجدول؛ لا يوجد دوام مقرر لهذا اليوم",
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);
    const computedAt = new Date().toISOString();
    if (persist && result.length) {
      const storedQuery = await env.DB.prepare(
        "SELECT employee_id AS employeeId,status,check_in_at AS checkInAt,check_out_at AS checkOutAt,schedule_type AS scheduleType FROM daily_attendance_status WHERE attendance_day=? AND employee_id IN (SELECT id FROM employees)",
      )
        .bind(day)
        .all<DailyStatusStoredRow>();
      const stored = new Map(
        (storedQuery.results || []).map((row) => [String(row.employeeId), row]),
      );
      const changed = result.filter((row) => {
        const previous = stored.get(row.employeeId);
        return (
          !previous ||
          String(previous.status || "") !== row.status ||
          String(previous.checkInAt || "") !== String(row.checkInAt || "") ||
          String(previous.checkOutAt || "") !== String(row.checkOutAt || "") ||
          String(previous.scheduleType || "") !== row.scheduleType
        );
      });
      if (changed.length) {
        const batchSize = 80;
        for (let offset = 0; offset < changed.length; offset += batchSize) {
          const chunk = changed.slice(offset, offset + batchSize);
          await env.DB.batch(
            chunk.map((row) =>
              env.DB.prepare(
                "INSERT INTO daily_attendance_status(attendance_day,employee_id,status,check_in_at,check_out_at,schedule_type,computed_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(attendance_day,employee_id) DO UPDATE SET status=excluded.status,check_in_at=excluded.check_in_at,check_out_at=excluded.check_out_at,schedule_type=excluded.schedule_type,computed_at=excluded.computed_at",
              ).bind(
                row.attendanceDay,
                row.employeeId,
                row.status,
                row.checkInAt,
                row.checkOutAt,
                row.scheduleType,
                computedAt,
              ),
            ),
          );
        }
      }
    }
    const counts = result.reduce<Record<string, number>>((acc, row) => {
      acc[row.status] = (acc[row.status] || 0) + 1;
      return acc;
    }, {});
    return json({
      attendanceDay: day,
      timezone,
      computedAt,
      total: result.length,
      counts,
      rosterCounts: {
        ...counts,
        REST: restEmployees.length,
      },
      employees: result,
      restEmployees,
    });
  } catch (error) {
    console.error("daily-status failed", error);
    return json({ error: "تعذر قراءة حالة الدوام من D1" }, 500);
  }
}
