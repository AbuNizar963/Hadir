export type EmployeeArrayValidation =
  | { ok: true; specialties?: string[]; workDays?: number[] }
  | { ok: false; error: string };

/**
 * Validate optional array fields before serializing them to D1.
 * Missing fields remain untouched; malformed values are rejected rather than
 * silently replacing persisted employee data with empty arrays.
 */
export function validateEmployeeArrayFields(
  body: Record<string, unknown>,
): EmployeeArrayValidation {
  const result: { ok: true; specialties?: string[]; workDays?: number[] } = {
    ok: true,
  };

  if (body.specialties !== undefined) {
    if (
      !Array.isArray(body.specialties) ||
      !body.specialties.every((item) => typeof item === "string")
    ) {
      return { ok: false, error: "قائمة التخصصات غير صالحة" };
    }
    result.specialties = body.specialties
      .map((item) => item.trim())
      .filter(Boolean);
  }

  if (body.workDays !== undefined) {
    if (
      !Array.isArray(body.workDays) ||
      !body.workDays.every(
        (day) => Number.isInteger(day) && day >= 0 && day <= 6,
      ) ||
      new Set(body.workDays).size !== body.workDays.length
    ) {
      return { ok: false, error: "أيام الدوام يجب أن تكون أيام أسبوع صحيحة دون تكرار" };
    }
    result.workDays = body.workDays as number[];
  }

  return result;
}
export function validateEmployeeBooleanFields(
  body: Record<string, unknown>,
): { ok: true } | { ok: false; error: string } {
  const fields = [
    "rotationDailyAttendanceEnabled",
    "isVip",
    "autoCheckIn",
    "autoCheckOut",
  ] as const;
  for (const field of fields) {
    if (body[field] !== undefined && typeof body[field] !== "boolean") {
      return { ok: false, error: "إعدادات التفعيل يجب أن تكون قيماً منطقية صحيحة" };
    }
  }
  return { ok: true };
}
