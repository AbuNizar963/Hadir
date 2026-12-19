import { getBackendDailyStatus } from "@/lib/backend";

export type DailyStatusCode =
  | "PRESENT"
  | "LATE"
  | "ABSENT"
  | "REST"
  | "LEAVE"
  | "PERMISSION"
  | "ESCAPED"
  | "NOT_STARTED"
  | "INVALID"
  | "HOLIDAY";

export type DailyStatusRow = {
  attendanceDay: string;
  employeeId: string;
  employeeName: string;
  jobNumber: string;
  status: DailyStatusCode;
  statusLabel: string;
  scheduleType: "ADMIN" | "ROTATION" | string;
  checkInAt: string | null;
  checkOutAt: string | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
};

export type DailyStatusResponse = {
  attendanceDay: string;
  timezone: string;
  computedAt: string;
  total: number;
  counts: Record<string, number>;
  employees: DailyStatusRow[];
};

/**
 * Read the canonical daily status from the configured backend.
 *
 * Escape status is calculated by the server against the requested day boundary.
 * Do not overlay the employee's current escape state onto historical dates.
 */
export async function getDailyStatus(
  day: string,
): Promise<DailyStatusResponse> {
  return getBackendDailyStatus<DailyStatusResponse>(day);
}
