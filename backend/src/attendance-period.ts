import { DEFAULT_SYSTEM_TIME_ZONE } from "./system-timezone";

export type AttendanceShift = {
  start: Date;
  end: Date;
  isWorkDay: boolean;
  kind: "ADMIN" | "ROTATION";
};
const DAY_MS = 86_400_000;
const DEFAULT_TZ = DEFAULT_SYSTEM_TIME_ZONE;
const PARTS_FORMATTERS = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(timeZone: string) {
  let formatter = PARTS_FORMATTERS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    PARTS_FORMATTERS.set(timeZone, formatter);
  }
  return formatter;
}
function parts(date: Date, tz: string) {
  const p = partsFormatter(tz).formatToParts(date);
  const get = (t: string) => p.find((x) => x.type === t)?.value || "";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
      get("weekday"),
    ),
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
  };
}
export function dateKey(date: Date, tz = DEFAULT_TZ) {
  const p = parts(date, tz);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}
function dayNumber(day: string) {
  return (
    Date.UTC(
      Number(day.slice(0, 4)),
      Number(day.slice(5, 7)) - 1,
      Number(day.slice(8, 10)),
    ) / DAY_MS
  );
}
function addDays(day: string, n: number) {
  return new Date((dayNumber(day) + n) * DAY_MS).toISOString().slice(0, 10);
}
function wallClockAsUtc(date: Date, tz: string) {
  const p = parts(date, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
}
export function localDateTime(
  day: string,
  value: string | null | undefined,
  tz = DEFAULT_TZ,
) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || ""));
  const h = Math.min(23, Math.max(0, Number(m?.[1] ?? 9))),
    minute = Math.min(59, Math.max(0, Number(m?.[2] ?? 0)));
  const wallTime = Date.UTC(
    Number(day.slice(0, 4)),
    Number(day.slice(5, 7)) - 1,
    Number(day.slice(8, 10)),
    h,
    minute,
  );
  const offsets = new Set<number>();
  for (const delta of [-36, -12, 0, 12, 36]) {
    const probe = new Date(wallTime + delta * 60 * 60 * 1000);
    offsets.add(
      Math.round(
        (wallClockAsUtc(probe, tz) -
          Math.floor(probe.getTime() / 60000) * 60000) /
          60000,
      ),
    );
  }
  const candidates = [...offsets].map(
    (offset) => new Date(wallTime - offset * 60000),
  );
  const exact = candidates.filter(
    (candidate) => wallClockAsUtc(candidate, tz) === wallTime,
  );
  if (exact.length) return exact.sort((a, b) => a.getTime() - b.getTime())[0];
  // If the configured wall time is skipped by a DST gap, move forward by the gap.
  const after = candidates
    .map((candidate) => ({ candidate, wall: wallClockAsUtc(candidate, tz) }))
    .filter((item) => item.wall > wallTime)
    .sort(
      (a, b) =>
        a.wall - b.wall || a.candidate.getTime() - b.candidate.getTime(),
    );
  return after[0]?.candidate || candidates[0] || new Date(wallTime);
}
function validTime(value: unknown): boolean {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(String(value || "").trim());
  if (!match) return false;
  const hour = Number(match[1]);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23;
}

export type RotationScheduleConfiguration = {
  startDay: string;
  startTime: string;
  onDays: number;
  offDays: number;
  cycleDays: number;
};

export function getRotationScheduleConfiguration(
  employee: any,
): RotationScheduleConfiguration | null {
  const startDay = String(employee?.rotationStartDate || "").slice(0, 10);
  const startTime = String(employee?.workStartTime || "").trim();
  const endTime = String(employee?.workEndTime || "").trim();
  const onValue = Number(employee?.rotationDaysOn ?? 4);
  const offValue = Number(employee?.rotationDaysOff ?? 4);
  const onDays = Math.floor(onValue);
  const offDays = Math.floor(offValue);
  const parsedDate = Date.parse(startDay + "T00:00:00.000Z");
  const validDate =
    /^\d{4}-\d{2}-\d{2}$/.test(startDay) &&
    Number.isFinite(parsedDate) &&
    new Date(parsedDate).toISOString().slice(0, 10) === startDay;

  if (
    !validDate ||
    !validTime(startTime) ||
    !validTime(endTime) ||
    !Number.isFinite(onValue) ||
    !Number.isFinite(offValue) ||
    !Number.isInteger(onValue) ||
    !Number.isInteger(offValue) ||
    onDays < 1 ||
    onDays > 31 ||
    offDays < 0 ||
    offDays > 31
  ) {
    return null;
  }

  return {
    startDay,
    startTime,
    onDays,
    offDays,
    cycleDays: onDays + offDays,
  };
}
function administrativeWorkDaysResult(employee: any): { valid: boolean; days: number[] } {
  let source: unknown;
  try {
    source = employee?.workDays !== undefined
      ? employee.workDays
      : JSON.parse(String(employee?.workDaysJson ?? "[]"));
  } catch {
    return { valid: false, days: [] };
  }
  if (
    !Array.isArray(source) ||
    source.some((day: unknown) =>
      !Number.isInteger(day) || Number(day) < 0 || Number(day) > 6
    )
  ) return { valid: false, days: [] };
  return {
    valid: true,
    days: [...new Set(source as number[])].sort((a, b) => a - b),
  };
}
export function isAdministrativeWorkDaysConfigurationValid(employee: any): boolean {
  return administrativeWorkDaysResult(employee).valid;
}
export function getAdministrativeWorkDays(employee: any): number[] {
  return administrativeWorkDaysResult(employee).days;
}
function rotationShiftForDay(
  employee: any,
  periodStartDay: string,
  tz: string,
): AttendanceShift {
  const time = String(employee.workStartTime || "").trim();
  const start = localDateTime(periodStartDay, time, tz);
  const on = Math.max(1, Math.floor(Number(employee.rotationDaysOn ?? 4)));
  const end = localDateTime(addDays(periodStartDay, on), time, tz);
  return { start, end, isWorkDay: true, kind: "ROTATION" };
}
export function getAttendanceShift(
  employee: any,
  instant = new Date(),
  tz = DEFAULT_TZ,
): AttendanceShift {
  const kind = String(employee?.scheduleType || "ADMIN")
    .trim()
    .toUpperCase();
  if (kind === "ROTATION") {
    const configuration = getRotationScheduleConfiguration(employee);
    if (!configuration)
      return {
        start: instant,
        end: instant,
        isWorkDay: false,
        kind: "ROTATION",
      };

    const { startDay, startTime, onDays: on, offDays: off } = configuration;
    const firstStart = localDateTime(startDay, startTime, tz);
    if (instant.getTime() < firstStart.getTime())
      return {
        start: firstStart,
        end: firstStart,
        isWorkDay: false,
        kind: "ROTATION",
      };
    const targetDay = dateKey(instant, tz),
      diff = Math.floor(dayNumber(targetDay) - dayNumber(startDay)),
      cycle = on + off,
      cycleIndex = Math.floor(diff / cycle),
      cycleDay = diff - cycleIndex * cycle,
      periodStartDay = addDays(startDay, cycleIndex * cycle),
      shift = rotationShiftForDay(
        { ...employee, workStartTime: startTime, rotationDaysOn: on },
        periodStartDay,
        tz,
      );
    if (cycleDay < on) return shift;
    if (cycleDay === on && instant.getTime() < shift.end.getTime())
      return shift;
    const nextStart = localDateTime(
      addDays(periodStartDay, cycle),
      startTime,
      tz,
    );
    return {
      start: nextStart,
      end: nextStart,
      isWorkDay: false,
      kind: "ROTATION",
    };
  }
  const startTime = String(employee.workStartTime || "").trim();
  const endTime = String(employee.workEndTime || "").trim();
  if (!validTime(startTime) || !validTime(endTime))
    return { start: instant, end: instant, isWorkDay: false, kind: "ADMIN" };
  const today = dateKey(instant, tz),
    yesterday = addDays(today, -1);
  for (const day of [today, yesterday]) {
    const start = localDateTime(day, startTime, tz),
      rawEnd = localDateTime(day, endTime, tz),
      end =
        rawEnd.getTime() <= start.getTime()
          ? localDateTime(addDays(day, 1), endTime, tz)
          : rawEnd;
    if (
      getAdministrativeWorkDays(employee).includes(parts(start, tz).weekday) &&
      instant.getTime() >= start.getTime() &&
      instant.getTime() <= end.getTime() + 60000
    )
      return { start, end, isWorkDay: true, kind: "ADMIN" };
  }
  const start = localDateTime(today, startTime, tz),
    rawEnd = localDateTime(today, endTime, tz),
    end =
      rawEnd.getTime() <= start.getTime()
        ? localDateTime(addDays(today, 1), endTime, tz)
        : rawEnd;
  return {
    start,
    end,
    isWorkDay: getAdministrativeWorkDays(employee).includes(parts(start, tz).weekday),
    kind: "ADMIN",
  };
}
export function getAttendanceShiftForDay(
  employee: any,
  day: string,
  tz = DEFAULT_TZ,
): AttendanceShift {
  const kind = String(employee?.scheduleType || "ADMIN")
    .trim()
    .toUpperCase();
  if (kind === "ROTATION") {
    const configuration = getRotationScheduleConfiguration(employee);
    if (!configuration) {
      const invalidTime = localDateTime(day, "00:00", tz);
      return {
        start: invalidTime,
        end: invalidTime,
        isWorkDay: false,
        kind: "ROTATION",
      };
    }

    const { startDay, onDays: on, offDays: off, startTime } = configuration;
    const diff = Math.floor(dayNumber(day) - dayNumber(startDay));
    if (diff < 0) {
      const notStarted = localDateTime(day, startTime, tz);
      return {
        start: notStarted,
        end: notStarted,
        isWorkDay: false,
        kind: "ROTATION",
      };
    }
    const cycle = on + off,
      cycleIndex = Math.floor(diff / cycle),
      cycleDay = diff - cycleIndex * cycle,
      periodStartDay = addDays(startDay, cycleIndex * cycle),
      period = rotationShiftForDay(
        { ...employee, workStartTime: startTime, rotationDaysOn: on },
        periodStartDay,
        tz,
      );
    return { ...period, isWorkDay: cycleDay < on };
  }
  const startTime = String(employee.workStartTime || "").trim();
  const endTime = String(employee.workEndTime || "").trim();
  if (!validTime(startTime) || !validTime(endTime)) {
    const invalidTime = localDateTime(day, "00:00", tz);
    return { start: invalidTime, end: invalidTime, isWorkDay: false, kind: "ADMIN" };
  }
  const start = localDateTime(day, startTime, tz),
    rawEnd = localDateTime(day, endTime, tz),
    end =
      rawEnd.getTime() <= start.getTime()
        ? localDateTime(addDays(day, 1), endTime, tz)
        : rawEnd;
  return {
    start,
    end,
    isWorkDay: getAdministrativeWorkDays(employee).includes(parts(start, tz).weekday),
    kind: "ADMIN",
  };
}
