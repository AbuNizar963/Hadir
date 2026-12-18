import { addDays, localDateTimeToInstant } from "./enterprise/time";
import { DEFAULT_SYSTEM_TIME_ZONE, getConfiguredSystemTimeZone } from "./system-timezone";

type RosterDatabase = Pick<D1Database, "prepare">;

export function dailyRosterMonthBounds(month: string): {
  startDate: string;
  endDate: string;
} {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) throw new RangeError("Invalid roster month");

  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  const nextYear = monthNumber === 12 ? year + 1 : year;
  const nextMonth = monthNumber === 12 ? 1 : monthNumber + 1;

  return {
    startDate: `${month}-01`,
    endDate: `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}-01`,
  };
}

function normalizedSpecialties(specialties: string[]): string[] {
  return Array.from(
    new Set(specialties.map((value) => String(value || "").trim()).filter(Boolean)),
  ).sort();
}

function specialtyFilterFor(specialties: string[]): string {
  return specialties.length
    ? " AND specialty IN (SELECT value FROM json_each(?))"
    : "";
}

function specialtyParameters(specialties: string[]): string[] {
  return specialties.length ? [JSON.stringify(specialties)] : [];
}

export async function dailyRosterSnapshot(
  db: RosterDatabase,
  month: string,
  specialties: string[] = [],
): Promise<{ hash: string; count: number }> {
  const { startDate, endDate } = dailyRosterMonthBounds(month);
  const selectedSpecialties = normalizedSpecialties(specialties);
  const rows = await db
    .prepare(
      `SELECT roster_date AS rosterDate,specialty,employee_id AS employeeId,
              position,phone,notes,sort_order AS sortOrder
         FROM daily_roster_assignments
        WHERE roster_date>=? AND roster_date<?${specialtyFilterFor(selectedSpecialties)}
        ORDER BY roster_date,specialty,sort_order,employee_id`,
    )
    .bind(startDate, endDate, ...specialtyParameters(selectedSpecialties))
    .all();
  const normalized = (rows.results || []).map((row: any) => ({
    rosterDate: String(row.rosterDate || ""),
    specialty: String(row.specialty || ""),
    employeeId: String(row.employeeId || ""),
    position: String(row.position || ""),
    phone: String(row.phone || ""),
    notes: String(row.notes || ""),
    sortOrder: Number(row.sortOrder || 0),
  }));
  const bytes = new TextEncoder().encode(JSON.stringify(normalized));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = Array.from(new Uint8Array(digest))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
  return { hash, count: normalized.length };
}

export async function dailyRosterEmployeeIds(
  db: RosterDatabase,
  month: string,
  specialties: string[] = [],
): Promise<string[]> {
  const { startDate, endDate } = dailyRosterMonthBounds(month);
  const selectedSpecialties = normalizedSpecialties(specialties);
  const rows = await db
    .prepare(
      `SELECT DISTINCT employee_id AS employeeId
         FROM daily_roster_assignments
        WHERE roster_date>=? AND roster_date<?${specialtyFilterFor(selectedSpecialties)}
        ORDER BY employee_id`,
    )
    .bind(startDate, endDate, ...specialtyParameters(selectedSpecialties))
    .all();
  const employeeIds = new Set<string>();
  for (const row of rows.results || []) {
    const employeeId = String((row as any).employeeId || "").trim();
    if (employeeId) employeeIds.add(employeeId);
  }
  return [...employeeIds].sort();
}

export async function dailyRosterApprovalDeadline(
  db: RosterDatabase,
  month: string,
  deadlineTime = "18:00",
  fallbackTimeZone = DEFAULT_SYSTEM_TIME_ZONE,
): Promise<string> {
  const timeZone = await getConfiguredSystemTimeZone(db as any, fallbackTimeZone);
  const previousMonthDay = addDays(`${month}-01`, -1);
  return localDateTimeToInstant(previousMonthDay, deadlineTime, timeZone).instant.toISOString();
}
