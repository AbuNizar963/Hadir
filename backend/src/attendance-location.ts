export type AttendanceLocationReference = {
  id: string;
};

export function resolveEmployeeAttendanceLocation<
  T extends AttendanceLocationReference,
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

  // The employee editor's empty location value is the established default
  // for the main workplace. Preserve that explicit product convention, but
  // never fall back to an arbitrary first row.
  const mainLocation = availableLocations.find(
    (location) => String(location.id) === "main",
  );
  if (mainLocation) return mainLocation;

  return availableLocations.length === 1 ? availableLocations[0] : null;
}
