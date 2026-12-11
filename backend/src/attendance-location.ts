export type AttendanceLocationReference = {
  id: string;
};

export function resolveEmployeeAttendanceLocation<T extends AttendanceLocationReference>(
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

  // A single configured location is unambiguous. With multiple locations,
  // silently selecting "main" or the first row can validate attendance at
  // the wrong workplace, so require an explicit employee assignment.
  return availableLocations.length === 1 ? availableLocations[0] : null;
}
