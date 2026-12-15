import { legacyAssignment } from "./enterprise/service";
import { expandScheduleOccurrences } from "./enterprise/schedules";
import { isDateKey } from "./enterprise/time";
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

export function validateDailyRosterEmployee(
  employee: DailyRosterEmployee,
  specialty: string,
  rosterDate: string,
  scheduleAssignments: ScheduleAssignment[] = [],
  timeZone = "UTC",
): DailyRosterEligibility {
  if (String(employee.status ?? "").toLowerCase() !== "active") {
    return { ok: false, reason: "employee-inactive" };
  }

  const specialties = parseSpecialties(employee.specialtiesJson);
  if (!specialties || !specialties.includes(specialty)) {
    return { ok: false, reason: "specialty-mismatch" };
  }

  if (!isDateKey(rosterDate)) {
    return { ok: false, reason: "schedule-ineligible" };
  }

  const effectiveAssignments = scheduleAssignments.length
    ? scheduleAssignments
    : [legacyAssignment(legacyScheduleEmployee(employee))];
  const occurrences = expandScheduleOccurrences(
    effectiveAssignments,
    rosterDate,
    rosterDate,
    timeZone,
    8,
  );

  if (occurrences.length === 0) {
    return { ok: false, reason: "schedule-ineligible" };
  }

  return { ok: true };
}
