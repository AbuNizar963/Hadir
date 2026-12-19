import { legacyAssignment } from "./enterprise/service";
import {
  expandScheduleOccurrences,
  resolveScheduleAssignment,
} from "./enterprise/schedules";
import { addDays, dayKey, daysBetween, isDateKey, weekdayOf } from "./enterprise/time";
import type { ScheduleAssignment } from "./enterprise/types";

export type DailyRosterEmployee = {
  id?: unknown;
  employeeRecordId?: unknown;
  name?: unknown;
  jobNumber?: unknown;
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
  | {
      ok: false;
      reason:
        | "employee-inactive"
        | "specialty-mismatch"
        | "schedule-ineligible";
    };

function parseSpecialties(value: unknown): string[] | null {
  try {
    const parsed = JSON.parse(String(value ?? "[]"));
    return Array.isArray(parsed)
      ? parsed.map((item) => String(item).trim()).filter(Boolean)
      : null;
  } catch {
    return null;
  }
}

function legacyScheduleEmployee(
  employee: DailyRosterEmployee,
): Parameters<typeof legacyAssignment>[0] {
  return {
    id: String(employee.id || employee.employeeRecordId || ""),
    name: String(employee.name || ""),
    jobNumber: String(employee.jobNumber || ""),
    status: String(employee.status || "terminated") as Parameters<
      typeof legacyAssignment
    >[0]["status"],
    locationId: null,
    organizationId: null,
    branchId: null,
    departmentId: null,
    scheduleType: String(employee.scheduleType || "ADMIN"),
    workStartTime:
      employee.workStartTime == null ? null : String(employee.workStartTime),
    workEndTime:
      employee.workEndTime == null ? null : String(employee.workEndTime),
    workDaysJson:
      employee.workDaysJson == null ? null : String(employee.workDaysJson),
    rotationStartDate:
      employee.rotationStartDate == null
        ? null
        : String(employee.rotationStartDate),
    rotationDaysOn:
      employee.rotationDaysOn == null
        ? null
        : Number(employee.rotationDaysOn),
    rotationDaysOff:
      employee.rotationDaysOff == null
        ? null
        : Number(employee.rotationDaysOff),
  };
}

function requiresScheduleOccurrenceExpansion(
  schedule: ScheduleAssignment["schedule"],
  defaultTimeZone: string,
): boolean {
  if (schedule.kind === "ROTATION") return false;
  if (schedule.timezone && schedule.timezone !== defaultTimeZone) return true;
  if (!Array.isArray(schedule.segments) || schedule.segments.length === 0) {
    return true;
  }

  return schedule.segments.some((segment) => {
    const rawDayOffset = Number(segment.dayOffset ?? 0);
    if (!Number.isFinite(rawDayOffset) || Math.floor(rawDayOffset) > 0) {
      return true;
    }

    const startMatch = /^(\d{1,2}):(\d{2})$/.exec(
      String(segment.start || ""),
    );
    if (!startMatch) return true;
    const startHour = Number(startMatch[1]);
    const startMinute = Number(startMatch[2]);
    if (startHour > 23 || startMinute > 59) return true;
    const startMinutes = startHour * 60 + startMinute;

    // Duration-based segments can cross a local-day boundary during daylight
    // saving transitions, so keep them on the full occurrence-expansion path.
    const duration = Number(segment.durationMinutes);
    if (Number.isFinite(duration) && duration > 0) return true;

    const endMatch = /^(\d{1,2}):(\d{2})$/.exec(
      String(segment.end || segment.start || ""),
    );
    if (!endMatch) return true;
    const endHour = Number(endMatch[1]);
    const endMinute = Number(endMatch[2]);
    if (endHour > 23 || endMinute > 59) return true;
    const endMinutes = endHour * 60 + endMinute;
    return endMinutes <= startMinutes;
  });
}

/**
 * Resolve schedule eligibility for a complete date range in one expansion.
 *
 * The previous month loader expanded the same employee's schedule separately
 * for every day. Each expansion also walked the eight-day overnight lookback
 * and repeatedly resolved time-zone boundaries. Expanding once for the month
 * preserves those overlap rules while avoiding repeated CPU-heavy work.
 */
export function getDailyRosterScheduleEligibleDates(
  employee: DailyRosterEmployee,
  fromDate: string,
  toDate: string,
  scheduleAssignments: ScheduleAssignment[] = [],
  timeZone = "UTC",
): Set<string> {
  const eligibleDates = new Set<string>();
  if (!isDateKey(fromDate) || !isDateKey(toDate) || fromDate > toDate) {
    return eligibleDates;
  }

  let legacy: ScheduleAssignment | null = null;
  const getLegacyAssignment = () => {
    legacy ??= legacyAssignment(legacyScheduleEmployee(employee));
    return legacy;
  };
  const effectiveAssignments = scheduleAssignments.length
    ? scheduleAssignments
    : [getLegacyAssignment()];

  const requiresOccurrenceExpansion = effectiveAssignments.some(
    (assignment) =>
      requiresScheduleOccurrenceExpansion(assignment.schedule, timeZone),
  );
  const occurrences = requiresOccurrenceExpansion
    ? expandScheduleOccurrences(
        effectiveAssignments,
        fromDate,
        toDate,
        timeZone,
        8,
      )
    : [];
  const occurrenceDates = new Set<string>();
  for (const occurrence of occurrences) {
    const occurrenceStartDate = dayKey(occurrence.start, timeZone);
    const occurrenceEndDate = dayKey(
      new Date(occurrence.end.getTime() - 1),
      timeZone,
    );
    let cursor = occurrenceStartDate < fromDate
      ? fromDate
      : occurrenceStartDate;
    const lastDate = occurrenceEndDate > toDate
      ? toDate
      : occurrenceEndDate;

    while (cursor <= lastDate) {
      occurrenceDates.add(cursor);
      cursor = addDays(cursor, 1);
    }
  }

  let rosterDate = fromDate;
  while (rosterDate <= toDate) {
    const resolved = resolveScheduleAssignment(
      effectiveAssignments,
      rosterDate,
    );
    const isNewRotationAnchorDate =
      String(employee.scheduleType || "").trim().toUpperCase() === "ROTATION" &&
      String(employee.rotationStartDate || "").trim() === rosterDate;
    // A schedule edit is recorded from the edit day, while the rotation
    // anchor can intentionally be an earlier first-work day. Preserve the
    // special first-work-day override used by the single-day validator.
    const assignment =
      isNewRotationAnchorDate &&
      resolved.assignment?.schedule.rotation?.anchorDate !== rosterDate
        ? getLegacyAssignment()
        : resolved.assignment ||
          (scheduleAssignments.length ? null : getLegacyAssignment());

    if (assignment?.schedule.kind === "ROTATION") {
      const rotation = assignment.schedule.rotation;
      if (rotation) {
        const cycleLength = rotation.onDays + rotation.offDays;
        const elapsedDays = daysBetween(rotation.anchorDate, rosterDate);
        if (
          Number.isInteger(rotation.onDays) &&
          rotation.onDays >= 1 &&
          Number.isInteger(rotation.offDays) &&
          rotation.offDays >= 0 &&
          isDateKey(rotation.anchorDate) &&
          cycleLength > 0 &&
          elapsedDays >= 0 &&
          elapsedDays % cycleLength < rotation.onDays
        ) {
          eligibleDates.add(rosterDate);
        }
      }
    } else if (
      assignment &&
      (requiresOccurrenceExpansion
        ? occurrenceDates.has(rosterDate)
        : Boolean(
            resolved.assignment &&
              (resolved.assignment.schedule.workDays.length === 0 ||
                resolved.assignment.schedule.workDays.includes(weekdayOf(rosterDate))),
          ))
    ) {
      eligibleDates.add(rosterDate);
    }

    rosterDate = addDays(rosterDate, 1);
  }

  return eligibleDates;
}

export function validateDailyRosterEmployee(
  employee: DailyRosterEmployee,
  specialty: string,
  rosterDate: string,
  scheduleAssignments: ScheduleAssignment[] = [],
  timeZone = "UTC",
  precomputedScheduleEligibleDates?: ReadonlySet<string>,
  precomputedSpecialties?: readonly string[],
): DailyRosterEligibility {
  if (String(employee.status ?? "").toLowerCase() !== "active") {
    return { ok: false, reason: "employee-inactive" };
  }

  const specialties =
    precomputedSpecialties ?? parseSpecialties(employee.specialtiesJson);
  if (!specialties || !specialties.includes(specialty)) {
    return { ok: false, reason: "specialty-mismatch" };
  }

  if (!isDateKey(rosterDate)) {
    return { ok: false, reason: "schedule-ineligible" };
  }

  const scheduleEligibleDates =
    precomputedScheduleEligibleDates ??
    getDailyRosterScheduleEligibleDates(
      employee,
      rosterDate,
      rosterDate,
      scheduleAssignments,
      timeZone,
    );
  if (!scheduleEligibleDates.has(rosterDate)) {
    return { ok: false, reason: "schedule-ineligible" };
  }

  return { ok: true };
}
