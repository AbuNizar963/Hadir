export type EmployeeScheduleCandidate = {
  scheduleType?: unknown;
  workStartTime?: unknown;
  workEndTime?: unknown;
  rotationStartDate?: unknown;
  rotationDaysOn?: unknown;
  rotationDaysOff?: unknown;
  workDays?: unknown;
  workDaysJson?: unknown;
};

export type ScheduleValidationResult =
  | { ok: true }
  | { ok: false; error: string };

function validClockTime(value: unknown): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(value ?? "").trim());
}

function validCalendarDate(value: unknown): boolean {
  const day = String(value ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const parsed = new Date(`${day}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}

export function validateEmployeeSchedule(
  candidate: EmployeeScheduleCandidate,
): ScheduleValidationResult {
  if (candidate.scheduleType === null || candidate.scheduleType === "")
    return { ok: false, error: "نوع جدول الدوام غير صالح" };
  const type = String(candidate.scheduleType ?? "ADMIN").trim().toUpperCase();
  if (type !== "ADMIN" && type !== "ROTATION")
    return { ok: false, error: "نوع جدول الدوام غير صالح" };

  if (!validClockTime(candidate.workStartTime) || !validClockTime(candidate.workEndTime))
    return { ok: false, error: "يجب تحديد وقت بداية ونهاية صحيحين بصيغة HH:MM" };

  if (type === "ROTATION") {
    if (!validCalendarDate(candidate.rotationStartDate))
      return { ok: false, error: "يجب تحديد تاريخ بداية مناوبة صحيح بصيغة YYYY-MM-DD" };
    const on = Number(candidate.rotationDaysOn ?? 4);
    const off = Number(candidate.rotationDaysOff ?? 4);
    if (!Number.isInteger(on) || on < 1 || on > 31 || !Number.isInteger(off) || off < 0 || off > 31)
      return { ok: false, error: "أيام العمل والراحة في المناوبة غير صحيحة" };
    return { ok: true };
  }

  let days: unknown = candidate.workDays;
  if (days === undefined) {
    try {
      days = JSON.parse(String(candidate.workDaysJson ?? "[]"));
    } catch {
      return { ok: false, error: "قائمة أيام العمل الإداري غير صالحة" };
    }
  }
  if (
    !Array.isArray(days) ||
    days.some((day) => !Number.isInteger(day) || Number(day) < 0 || Number(day) > 6)
  )
    return { ok: false, error: "قائمة أيام العمل الإداري غير صالحة" };

  return { ok: true };
}
