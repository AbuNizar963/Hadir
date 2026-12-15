export type DailyRosterEmployee = {
  status?: unknown;
  specialtiesJson?: unknown;
  scheduleType?: unknown;
  rotationStartDate?: unknown;
  workStartTime?: unknown;
  workEndTime?: unknown;
  rotationDaysOn?: unknown;
  rotationDaysOff?: unknown;
  workDaysJson?: unknown;
};

export type DailyRosterEligibility =
  | { ok: true }
  | { ok: false; reason: "employee-inactive" | "specialty-mismatch" | "schedule-ineligible" };

const DAY_MS = 86_400_000;

function validDateKey(value: unknown): value is string {
  const day = String(value ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const [year, month, date] = day.split("-").map(Number);
  const parsed = new Date(0);
  parsed.setUTCHours(0, 0, 0, 0);
  parsed.setUTCFullYear(year, month - 1, date);
  return parsed.toISOString().slice(0, 10) === day;
}

function dayNumber(day: string): number {
  const [year, month, date] = day.split("-").map(Number);
  const parsed = new Date(0);
  parsed.setUTCHours(0, 0, 0, 0);
  parsed.setUTCFullYear(year, month - 1, date);
  return parsed.getTime() / DAY_MS;
}

function parseJsonArray(value: unknown): unknown[] | null {
  try {
    const parsed = JSON.parse(String(value ?? "[]"));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function validClock(value: unknown): value is string {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(value ?? "").trim());
}

function scheduledOnDate(employee: DailyRosterEmployee, date: string): boolean {
  const start = String(employee.workStartTime ?? "").trim();
  const end = String(employee.workEndTime ?? "").trim();
  if (!validClock(start) || !validClock(end)) return false;

  const scheduleType = String(employee.scheduleType ?? "ADMIN").trim().toUpperCase();
  if (scheduleType === "ADMIN") {
    const rawDays = parseJsonArray(employee.workDaysJson);
    if (!rawDays || rawDays.some((day) => !Number.isInteger(day) || Number(day) < 0 || Number(day) > 6))
      return false;
    const workDays = new Set(rawDays.map(Number));
    const weekday = new Date(dayNumber(date) * DAY_MS).getUTCDay();
    if (workDays.has(weekday)) return true;

    // An administrative shift may continue past midnight from the previous day.
    if (end <= start) {
      const previousWeekday = new Date((dayNumber(date) - 1) * DAY_MS).getUTCDay();
      return end !== "00:00" && workDays.has(previousWeekday);
    }
    return false;
  }

  if (scheduleType !== "ROTATION") return false;
  const startDate = String(employee.rotationStartDate ?? "").slice(0, 10);
  const daysOn = Number(employee.rotationDaysOn ?? 4);
  const daysOff = Number(employee.rotationDaysOff ?? 4);
  if (
    !validDateKey(startDate) ||
    !Number.isInteger(daysOn) || daysOn < 1 || daysOn > 31 ||
    !Number.isInteger(daysOff) || daysOff < 0 || daysOff > 31
  ) return false;
  const elapsedDays = dayNumber(date) - dayNumber(startDate);
  if (elapsedDays < 0) return false;
  const cycleLength = daysOn + daysOff;
  return cycleLength > 0 && elapsedDays % cycleLength < daysOn;
}

export function validateDailyRosterEmployee(
  employee: DailyRosterEmployee,
  specialty: string,
  rosterDate: string,
): DailyRosterEligibility {
  if (String(employee.status ?? "").toLowerCase() !== "active")
    return { ok: false, reason: "employee-inactive" };

  const specialties = parseJsonArray(employee.specialtiesJson);
  if (!specialties || !specialties.some((value) => String(value).trim() === specialty))
    return { ok: false, reason: "specialty-mismatch" };

  if (!validDateKey(rosterDate) || !scheduledOnDate(employee, rosterDate))
    return { ok: false, reason: "schedule-ineligible" };

  return { ok: true };
}
