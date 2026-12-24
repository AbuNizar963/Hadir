/**
 * Time-zone primitives for the enterprise attendance engine.
 *
 * All persisted instants are absolute UTC values. Wall-clock values only exist
 * inside schedule definitions and are resolved through an explicit IANA zone.
 */

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const formatterCache = new Map<string, Intl.DateTimeFormat>();
const localInstantCache = new Map<
  string,
  { instantMs: number; resolution: LocalResolution; alternativesMs: number[] }
>();
const LOCAL_INSTANT_CACHE_LIMIT = 2048;

export type LocalParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
};

export type LocalResolution = "exact" | "ambiguous" | "nonexistent";

export type LocalInstant = {
  instant: Date;
  resolution: LocalResolution;
  /** All exact matches for ambiguous wall times, earliest first. */
  alternatives: Date[];
};

export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
      weekday: "short",
    });
    formatterCache.set(timeZone, formatter);
  }
  return formatter;
}

export function partsInZone(instant: Date | string | number, timeZone: string): LocalParts {
  const date = instant instanceof Date ? instant : new Date(instant);
  const parts = formatterFor(timeZone).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
    second: Number(get("second")),
    weekday: weekday < 0 ? 0 : weekday,
  };
}

/** Offset of the zone at the given instant: local wall clock minus UTC. */
export function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = partsInZone(instant, timeZone);
  const wall = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return wall - Math.floor(instant.getTime() / 1000) * 1000;
}

export function dayKey(instant: Date | string | number, timeZone: string): string {
  const parts = partsInZone(instant, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function isDateKey(value: unknown): value is string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const parsed = new Date(0);
  parsed.setUTCHours(0, 0, 0, 0);
  parsed.setUTCFullYear(year, month - 1, day);
  return parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day;
}

export function dayNumber(date: string): number {
  return (
    Date.UTC(
      Number(date.slice(0, 4)),
      Number(date.slice(5, 7)) - 1,
      Number(date.slice(8, 10)),
    ) / DAY_MS
  );
}

export function addDays(date: string, days: number): string {
  return new Date((dayNumber(date) + days) * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

export function weekdayOf(date: string): number {
  return new Date(dayNumber(date) * DAY_MS).getUTCDay();
}

export function parseTimeOfDay(value: string | null | undefined, fallback = "00:00"): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || "").trim());
  const raw = match || /^(\d{1,2}):(\d{2})$/.exec(fallback)!;
  const hour = Math.min(23, Math.max(0, Number(raw[1])));
  const minute = Math.min(59, Math.max(0, Number(raw[2])));
  return { hour, minute };
}

/**
 * Resolve a local wall-clock value to an absolute instant.
 *
 * DST policy (documented in docs/enterprise-attendance/ARCHITECTURE.md):
 * - ambiguous (clock moved back): the earliest occurrence is used;
 * - nonexistent (clock moved forward): the wall time is shifted forward by the
 *   size of the gap, which is the behaviour of SAP/Oracle time evaluation.
 */
function cloneLocalInstant(
  value: { instantMs: number; resolution: LocalResolution; alternativesMs: number[] },
): LocalInstant {
  return {
    instant: new Date(value.instantMs),
    resolution: value.resolution,
    alternatives: value.alternativesMs.map((instant) => new Date(instant)),
  };
}

function cacheLocalInstant(key: string, value: LocalInstant): LocalInstant {
  if (!localInstantCache.has(key) && localInstantCache.size >= LOCAL_INSTANT_CACHE_LIMIT) {
    const oldestKey = localInstantCache.keys().next().value;
    if (oldestKey !== undefined) localInstantCache.delete(oldestKey);
  }
  const cached = {
    instantMs: value.instant.getTime(),
    resolution: value.resolution,
    alternativesMs: value.alternatives.map((instant) => instant.getTime()),
  };
  localInstantCache.set(key, cached);
  return cloneLocalInstant(cached);
}

export function localDateTimeToInstant(
  date: string,
  time: string,
  timeZone: string,
): LocalInstant {
  const cacheKey = `${timeZone}\\u0000${date}\\u0000${time}`;
  const cached = localInstantCache.get(cacheKey);
  if (cached) {
    // Refresh insertion order to keep frequently used schedule times hot.
    localInstantCache.delete(cacheKey);
    localInstantCache.set(cacheKey, cached);
    return cloneLocalInstant(cached);
  }

  const { hour, minute } = parseTimeOfDay(time);
  const wall = Date.UTC(
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)) - 1,
    Number(date.slice(8, 10)),
    hour,
    minute,
  );
  const offsets = new Set<number>();
  for (const deltaDays of [-7, -2, -1, 0, 1, 2, 7]) {
    offsets.add(zoneOffsetMs(new Date(wall + deltaDays * DAY_MS), timeZone));
  }
  const candidates = [...offsets]
    .map((offset) => new Date(wall - offset))
    .sort((a, b) => a.getTime() - b.getTime());
  const exact = candidates.filter((candidate) => {
    const parts = partsInZone(candidate, timeZone);
    return (
      Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) === wall
    );
  });
  if (exact.length === 1) {
    return cacheLocalInstant(cacheKey, {
      instant: exact[0],
      resolution: "exact",
      alternatives: exact,
    });
  }
  if (exact.length > 1) {
    return cacheLocalInstant(cacheKey, {
      instant: exact[0],
      resolution: "ambiguous",
      alternatives: exact,
    });
  }
  const forward = candidates
    .map((candidate) => {
      const parts = partsInZone(candidate, timeZone);
      return {
        candidate,
        wall: Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute),
      };
    })
    .filter((item) => item.wall > wall)
    .sort((a, b) => a.wall - b.wall || a.candidate.getTime() - b.candidate.getTime());
  return cacheLocalInstant(cacheKey, {
    instant: forward[0]?.candidate || new Date(wall),
    resolution: "nonexistent",
    alternatives: forward.map((item) => item.candidate),
  });
}

export function startOfLocalDay(date: string, timeZone: string): Date {
  return localDateTimeToInstant(date, "00:00", timeZone).instant;
}

export function endOfLocalDay(date: string, timeZone: string): Date {
  return startOfLocalDay(addDays(date, 1), timeZone);
}

export function minutesBetween(from: Date | string, to: Date | string): number {
  const start = from instanceof Date ? from : new Date(from);
  const end = to instanceof Date ? to : new Date(to);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return 0;
  return Math.round((end.getTime() - start.getTime()) / MINUTE_MS);
}

export function overlapMinutes(
  aStart: Date | string,
  aEnd: Date | string,
  bStart: Date | string,
  bEnd: Date | string,
): number {
  const start = Math.max(
    (aStart instanceof Date ? aStart : new Date(aStart)).getTime(),
    (bStart instanceof Date ? bStart : new Date(bStart)).getTime(),
  );
  const end = Math.min(
    (aEnd instanceof Date ? aEnd : new Date(aEnd)).getTime(),
    (bEnd instanceof Date ? bEnd : new Date(bEnd)).getTime(),
  );
  return end > start ? Math.round((end - start) / MINUTE_MS) : 0;
}

export function iso(instant: Date): string {
  return instant.toISOString();
}

export function parseInstant(value: string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

export function localTimeLabel(instant: Date | string, timeZone: string): string {
  const parts = partsInZone(instant, timeZone);
  return `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

/** Minutes of [start, end) that fall inside the daily night window in the zone. */
export function nightMinutes(
  start: Date,
  end: Date,
  timeZone: string,
  window: { start: string; end: string },
): number {
  if (end.getTime() <= start.getTime()) return 0;
  let total = 0;
  let cursor = dayKey(start, timeZone);
  const lastDay = dayKey(new Date(end.getTime() - 1), timeZone);
  let guard = 0;
  while (cursor <= lastDay && guard < 400) {
    const nightStart = localDateTimeToInstant(cursor, window.start, timeZone).instant;
    const nightEnd = localDateTimeToInstant(addDays(cursor, 1), window.end, timeZone).instant;
    total += overlapMinutes(start, end, nightStart, nightEnd);
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return total;
}

/** Minutes of [start, end) that fall on the given local calendar dates. */
export function holidayMinutes(
  start: Date,
  end: Date,
  timeZone: string,
  holidayDates: ReadonlySet<string>,
): number {
  if (end.getTime() <= start.getTime() || holidayDates.size === 0) return 0;
  let total = 0;
  let cursor = dayKey(start, timeZone);
  const lastDay = dayKey(new Date(end.getTime() - 1), timeZone);
  let guard = 0;
  while (cursor <= lastDay && guard < 400) {
    if (holidayDates.has(cursor)) {
      total += overlapMinutes(start, end, startOfLocalDay(cursor, timeZone), endOfLocalDay(cursor, timeZone));
    }
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return total;
}

export function roundMinutes(minutes: number, mode: "NONE" | "NEAREST", step: number): number {
  if (mode === "NONE" || step <= 1) return Math.max(0, Math.round(minutes));
  return Math.max(0, Math.round(minutes / step) * step);
}
