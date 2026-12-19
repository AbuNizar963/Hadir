export type EmployeeConfigurationRow = {
  status?: string | null;
  scheduleType?: string | null;
  locationId?: string | null;
  workStartTime?: string | null;
  workEndTime?: string | null;
  rotationStartDate?: string | null;
};

export type EmployeeConfigurationHealth = {
  activeEmployees: number;
  locationCount: number;
  unassignedLocationCount: number;
  locationAssignmentRisk: boolean;
  incompleteRotationScheduleCount: number;
  hasWarnings: boolean;
};

function isValidClockTime(value: unknown): boolean {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(String(value ?? "").trim());
  if (!match) return false;
  const hour = Number(match[1]);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23;
}

function isValidIsoDay(value: unknown): boolean {
  const day = String(value ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const parsed = new Date(`${day}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}

export function summarizeEmployeeConfigurationHealth(
  employees: EmployeeConfigurationRow[],
  locationCount: number,
): EmployeeConfigurationHealth {
  const active = employees.filter(
    (employee) => String(employee.status || "").toLowerCase() === "active",
  );
  const unassignedLocationCount = active.filter(
    (employee) => !String(employee.locationId || "").trim(),
  ).length;
  const incompleteRotationScheduleCount = active.filter((employee) => {
    if (String(employee.scheduleType || "").toUpperCase() !== "ROTATION")
      return false;
    return (
      !isValidClockTime(employee.workStartTime) ||
      !isValidClockTime(employee.workEndTime) ||
      !isValidIsoDay(employee.rotationStartDate)
    );
  }).length;
  const normalizedLocationCount = Math.max(0, Math.floor(locationCount));

  return {
    activeEmployees: active.length,
    locationCount: normalizedLocationCount,
    unassignedLocationCount,
    locationAssignmentRisk:
      unassignedLocationCount > 0 && normalizedLocationCount > 1,
    incompleteRotationScheduleCount,
    hasWarnings:
      unassignedLocationCount > 0 || incompleteRotationScheduleCount > 0,
  };
}
