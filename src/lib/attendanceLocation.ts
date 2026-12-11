export type EmployeeLocationReference = {
  id: string;
};

export function resolveEmployeeAttendanceLocation<
  T extends EmployeeLocationReference,
>(
  employeeLocationId: string | null | undefined,
  availableLocations: T[],
): T | null {
  const assignedId = String(employeeLocationId || "").trim();

  if (assignedId) {
    return (
      availableLocations.find(
        (location) => String(location.id) === assignedId,
      ) || null
    );
  }

  // The employee editor treats an empty assignment as the main workplace.
  // Preserve that explicit default; never choose an arbitrary first row.
  const mainLocation = availableLocations.find(
    (location) => String(location.id) === "main",
  );
  if (mainLocation) return mainLocation;

  return availableLocations.length === 1 ? availableLocations[0] : null;
}
