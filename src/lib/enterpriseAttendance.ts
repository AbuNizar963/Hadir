import { backendGet } from "@/lib/backend";

export type EnterpriseEventType =
  | "CHECK_IN"
  | "CHECK_OUT"
  | "BREAK_START"
  | "BREAK_END"
  | "ADJUSTMENT";

export type EnterpriseActivityRow = {
  eventId: string;
  employeeId: string;
  type: EnterpriseEventType;
  occurredAt: string;
  localTime: string;
  timezone: string;
  source: string;
  deviceId: string | null;
  shiftId: string | null;
  scheduleAssignmentId: string | null;
  voided: boolean;
  amended: boolean;
};

export type EnterpriseMinutes = {
  scheduled: number;
  actual: number;
  expected: number;
  estimated: number;
  approved: number;
  payable: number;
  late: number;
  earlyLeave: number;
  overtime: number;
  night: number;
  holiday: number;
};

export type EnterpriseDayStatusRow = {
  employeeId: string;
  employeeName: string;
  jobNumber: string;
  attendanceDay: string;
  status: string;
  scheduled: boolean;
  actualStart: string | null;
  actualEnd: string | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  minutes: EnterpriseMinutes;
  exceptions: string[];
  shiftIds: string[];
};

export type EnterpriseShiftRow = {
  shiftId: string;
  employeeId: string;
  scheduledStart: string;
  scheduledEnd: string;
  actualStart: string | null;
  actualEnd: string | null;
  status: string;
  breakMinutes: number;
  paidBreakMinutes: number;
  unpaidBreakMinutes: number;
  workedMinutes: number;
  calendarDays: string[];
  spansDays: number;
  exceptions: string[];
};

export type EnterpriseHoursRow = {
  employeeId: string;
  attendanceDay: string;
  shifts: number;
  minutes: EnterpriseMinutes;
};

export type EnterpriseEmployee = {
  id: string;
  name: string;
  jobNumber: string;
  status: string;
};

const query = (params: Record<string, string | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  return search.toString();
};

export async function getEnterpriseActivity(
  date: string,
  employeeId?: string,
): Promise<EnterpriseActivityRow[]> {
  const data = await backendGet<{ events: EnterpriseActivityRow[] }>(
    `/api/enterprise/reports/activity?${query({ date, employeeId })}`,
    "admin",
  );
  return data.events || [];
}

export async function getEnterpriseDayStatus(
  date: string,
  employeeId?: string,
): Promise<{ counts: Record<string, number>; employees: EnterpriseDayStatusRow[] }> {
  return backendGet<{ counts: Record<string, number>; employees: EnterpriseDayStatusRow[] }>(
    `/api/enterprise/reports/day-status?${query({ date, employeeId })}`,
    "admin",
  );
}

export async function getEnterpriseShifts(
  employeeId: string,
  from: string,
  to: string,
): Promise<EnterpriseShiftRow[]> {
  const data = await backendGet<{ shifts: EnterpriseShiftRow[] }>(
    `/api/enterprise/reports/shifts?${query({ employeeId, from, to })}`,
    "admin",
  );
  return data.shifts || [];
}

export async function getEnterpriseHours(
  from: string,
  to: string,
  employeeId?: string,
): Promise<EnterpriseHoursRow[]> {
  const data = await backendGet<{ rows: EnterpriseHoursRow[] }>(
    `/api/enterprise/reports/hours?${query({ from, to, employeeId })}`,
    "admin",
  );
  return data.rows || [];
}

export async function getEnterpriseEmployees(): Promise<EnterpriseEmployee[]> {
  const data = await backendGet<{ employees: EnterpriseEmployee[] }>(
    "/api/enterprise/employees",
    "admin",
  );
  return data.employees || [];
}
