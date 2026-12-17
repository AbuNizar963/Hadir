export type DailyRosterEmployeeLoadStatus = "loading" | "loaded" | "error";

type DailyRosterEmployee = {
  id: string | number;
};

type DailyRosterSyncSafetyInput = {
  status: DailyRosterEmployeeLoadStatus;
  selectedSpecialties: string[];
  savedEmployeesBySpecialty: Record<string, string[]>;
  employees: DailyRosterEmployee[];
};

/**
 * A roster sync may remove assignments that are absent from its calculated
 * target set. Only allow it after the employee directory has loaded
 * successfully and every saved employee selection can be resolved.
 *
 * Keeping unresolved selections blocks destructive reconciliation when the
 * API returns an empty or partial directory response.
 */
export function canSyncDailyRosterEmployees({
  status,
  selectedSpecialties,
  savedEmployeesBySpecialty,
  employees,
}: DailyRosterSyncSafetyInput): boolean {
  if (status !== "loaded") return false;

  const availableEmployeeIds = new Set(
    employees.map((employee) => String(employee.id)),
  );

  return selectedSpecialties.every((specialty) =>
    (savedEmployeesBySpecialty[specialty] || []).every((employeeId) =>
      availableEmployeeIds.has(String(employeeId)),
    ),
  );
}
