import { addDays, localDateTimeToInstant } from "./enterprise/time";
import { DEFAULT_SYSTEM_TIME_ZONE, getConfiguredSystemTimeZone } from "./system-timezone";

type RosterDatabase = {
  prepare(sql: string): any;
};

export async function dailyRosterSnapshot(
  db: RosterDatabase,
  month: string,
  specialties: string[] = [],
): Promise<{ hash: string; count: number }> {
  const normalizedSpecialties = Array.from(
    new Set(specialties.map((value) => String(value || "").trim()).filter(Boolean)),
  ).sort();
  const specialtyFilter = normalizedSpecialties.length
    ? " AND specialty IN (SELECT value FROM json_each(?))"
    : "";
  const params = normalizedSpecialties.length
    ? [month, JSON.stringify(normalizedSpecialties)]
    : [month];
  const rows = await db
    .prepare(
      `SELECT roster_date AS rosterDate,specialty,employee_id AS employeeId,
              position,phone,notes,sort_order AS sortOrder
         FROM daily_roster_assignments
        WHERE substr(roster_date,1,7)=?${specialtyFilter}
        ORDER BY roster_date,specialty,sort_order,employee_id`,
    )
    .bind(...params)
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
  const normalizedSpecialties = Array.from(
    new Set(specialties.map((value) => String(value || "").trim()).filter(Boolean)),
  );
  const specialtyFilter = normalizedSpecialties.length
    ? " AND specialty IN (SELECT value FROM json_each(?))"
    : "";
  const params = normalizedSpecialties.length
    ? [month, JSON.stringify(normalizedSpecialties)]
    : [month];
  const rows = await db
    .prepare(
      `SELECT DISTINCT employee_id AS employeeId
         FROM daily_roster_assignments
        WHERE substr(roster_date,1,7)=?${specialtyFilter}
        ORDER BY employee_id`,
    )
    .bind(...params)
    .all();
  return (rows.results || [])
    .map((row: any) => String(row.employeeId || ""))
    .filter(Boolean);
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
