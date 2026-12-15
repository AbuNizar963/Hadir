import type {
  AttendanceRecord,
  AuditEntry,
  Employee,
  EmployeeRequest,
  RequestType,
  Settings,
} from "@/types";
import { generateId } from "@/lib/utils";
import { getDeviceId, getClientIpPlaceholder } from "@/lib/device";
import {
  backendEnabled,
  createBackendAttendance,
  createBackendRequest,
  updateBackendRequest,
  saveBackendSettings,
} from "@/lib/backend";
import { syncEmployeesToCloud, removeEmployeeFromCloud } from "@/lib/cloudSync";
import { getD1View } from "@/lib/d1View";
import {
  hydrateLocalData,
  restoreLocalCloudDataCache,
} from "@/lib/cloudDataSync";
import { DEFAULT_SYSTEM_TIME_ZONE } from "@/lib/systemTimezone";

export type { EmployeeRequest, RequestType } from "@/types";

const K = {
  SESSION: "hadir.session",
  MANAGER_SESSION: "hadir.manager_session",
} as const;

/**
 * Safe local defaults only.
 *
 * Production credentials are provisioned and verified by the backend/D1
 * authentication flow. No default username or password is embedded in the
 * frontend bundle.
 */
export const defaultSettings: Settings = {
  qrCode: "HADIR-SITE-01-STATIC",
  timezone: DEFAULT_SYSTEM_TIME_ZONE,
  workSiteLat: 24.7136,
  workSiteLng: 46.6753,
  radiusMeters: 100,
  workStart: "08:00",
  workEnd: "16:00",
  lateGraceMinutes: 10,
  ownerUsername: "",
  ownerPasswordHash: "",
  ownerName: "المالك",
  managerUsername: "",
  managerPasswordHash: "",
  managerName: "",
  supervisorUsername: "",
  supervisorPasswordHash: "",
  supervisorName: "",
  adminAccounts: [],
  brandName: "حاضِر",
  brandLogo: null,
  locations: [],
  holidayCountry: "",
};

export function getSettings(): Settings {
  if (!backendEnabled) {
    return defaultSettings;
  }

  const view = getD1View();
  const base = view.settings || defaultSettings;

  return {
    ...base,
    locations: view.locations.length ? view.locations : base.locations || [],
  };
}

export async function saveSettings(next: Settings): Promise<void> {
  if (backendEnabled) {
    await saveBackendSettings(next);
    await hydrateLocalData();
    return;
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("hadir:settings-changed"));
  }
}

export function getEmployees(): Employee[] {
  return backendEnabled ? getD1View().employees : [];
}

export function saveEmployees(
  list: Employee[],
  pins?: Record<string, string>,
): void {
  if (!backendEnabled) return;

  const remote = getD1View().employees;

  for (const oldEmployee of remote) {
    if (
      !list.some(
        (employee) =>
          employee.id === oldEmployee.id ||
          employee.jobNumber === oldEmployee.jobNumber,
      )
    ) {
      void removeEmployeeFromCloud(oldEmployee.id);
    }
  }

  void syncEmployeesToCloud(list, pins).then(() => hydrateLocalData());
}

export function getAttendance(): AttendanceRecord[] {
  return backendEnabled ? getD1View().attendance : [];
}

export function addAttendance(record: AttendanceRecord): void {
  if (!backendEnabled) return;

  void createBackendAttendance({
    ...record,
    id: undefined as never,
    ip: undefined as never,
  } as any).then(() => hydrateLocalData());
}

export function getAudit(): AuditEntry[] {
  return backendEnabled ? getD1View().audit : [];
}

export function addAudit(_entry: AuditEntry): void {
  if (backendEnabled) return;
}

export function getRequests(): EmployeeRequest[] {
  return backendEnabled ? getD1View().requests : [];
}

export function addRequest(
  request: Omit<EmployeeRequest, "id" | "status" | "createdAt">,
): EmployeeRequest {
  const full: EmployeeRequest = {
    ...request,
    id: generateId(),
    status: "pending",
    createdAt: new Date().toISOString(),
  };

  if (backendEnabled) {
    void createBackendRequest(request).then(() => hydrateLocalData());
  }

  return full;
}

export function updateRequestStatus(
  id: string,
  status: "approved" | "rejected",
): void {
  if (backendEnabled) {
    void updateBackendRequest(id, status).then(() => hydrateLocalData());
  }
}

export interface Session {
  employeeId: string;
  jobNumber: string;
  name: string;
  loginAt: string;
  role?: string;
}

export interface ManagerSession {
  loginAt: string;
  name?: string;
  role?: string;
  jobNumber?: string;
  accountId?: string;
}

const sessionMemory = new Map<string, unknown>();

function readSession<T>(key: string): T | null {
  if (sessionMemory.has(key)) return (sessionMemory.get(key) as T | null) ?? null;
  if (typeof window === "undefined") return null;

  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;

    // Older releases stored names and job numbers in browser storage. Keep
    // only the minimum identity needed to restore the authenticated session;
    // the full display profile is rehydrated from the backend after login.
    if (key === K.SESSION && parsed && typeof parsed.employeeId === "string") {
      const safeSession = {
        employeeId: parsed.employeeId,
        jobNumber: parsed.employeeId,
        name: "الموظف",
        loginAt: typeof parsed.loginAt === "string" ? parsed.loginAt : "",
        role: typeof parsed.role === "string" ? parsed.role : undefined,
      };
      try {
        const persistedSession = {
          employeeId: safeSession.employeeId,
          loginAt: safeSession.loginAt,
          role: safeSession.role,
        };
        if (raw !== JSON.stringify(persistedSession)) {
          localStorage.setItem(key, JSON.stringify(persistedSession));
        }
      } catch {
        // The sanitized in-memory identity remains usable when storage is blocked.
      }
      return safeSession as T;
    }
    if (key === K.MANAGER_SESSION && parsed && typeof parsed.role === "string") {
      const safeSession = {
        loginAt: typeof parsed.loginAt === "string" ? parsed.loginAt : "",
        role: parsed.role,
        accountId: typeof parsed.accountId === "string" ? parsed.accountId : undefined,
        name: "الإدارة",
      };
      const persistedSession = {
        loginAt: safeSession.loginAt,
        role: safeSession.role,
        accountId: safeSession.accountId,
      };
      try {
        if (raw !== JSON.stringify(persistedSession)) {
          localStorage.setItem(key, JSON.stringify(persistedSession));
        }
      } catch {
        // The sanitized in-memory identity remains usable when storage is blocked.
      }
      return safeSession as T;
    }
    return null;
  } catch {
    return null;
  }
}

function writeSession<T>(key: string, value: T | null): void {
  if (typeof window === "undefined") return;

  if (value === null) {
    sessionMemory.delete(key);
    localStorage.removeItem(key);
    return;
  }

  sessionMemory.set(key, value);
  if (key === K.SESSION) {
    const session = value as Session;
    localStorage.setItem(
      key,
      JSON.stringify({
        employeeId: session.employeeId,
        loginAt: session.loginAt,
        role: session.role,
      }),
    );
    return;
  }
  if (key === K.MANAGER_SESSION) {
    const session = value as ManagerSession;
    localStorage.setItem(
      key,
      JSON.stringify({
        loginAt: session.loginAt,
        role: session.role,
        accountId: session.accountId,
      }),
    );
    return;
  }

  localStorage.setItem(key, JSON.stringify(value));
}

export function getSession(): Session | null {
  return readSession<Session>(K.SESSION);
}

export function setSession(session: Session | null): void {
  writeSession(K.SESSION, session);
}

export function getManagerSession(): ManagerSession | null {
  return readSession<ManagerSession>(K.MANAGER_SESSION);
}

export function setManagerSession(session: ManagerSession | null): void {
  writeSession(K.MANAGER_SESSION, session);
}

export function seedIfEmpty(): void {
  if (backendEnabled) {
    // Restore only a fresh cache scoped to the previously authenticated manager.
    // The remote hydration below replaces it when the server is reachable.
    restoreLocalCloudDataCache();
    void hydrateLocalData();
  }
}

export function resetAll(): void {
  if (backendEnabled) return;

  if (typeof window !== "undefined") {
    localStorage.removeItem(K.SESSION);
    localStorage.removeItem(K.MANAGER_SESSION);
  }
}

export function findEmployeeByJobNumber(
  jobNumber: string,
): Employee | undefined {
  const normalized = jobNumber.trim();
  return getEmployees().find(
    (employee) => employee.jobNumber.trim() === normalized,
  );
}

function parseTime(value: string): { hours: number; minutes: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);

  if (hours > 23 || minutes > 59) return null;

  return { hours, minutes };
}

export function isShiftOver(employee?: Employee): boolean {
  const settings = getSettings();
  const time = parseTime(employee?.workEndTime || settings.workEnd);

  if (!time) return false;

  const now = new Date();
  const end = new Date(now);
  end.setHours(time.hours, time.minutes, 0, 0);

  return now.getTime() >= end.getTime();
}

export function forceCheckInByManager(
  employeeOrId: Employee | string,
  type: "check-in" | "check-out" | "checkIn" | "checkOut",
): AttendanceRecord | null {
  const employee =
    typeof employeeOrId === "string"
      ? getEmployees().find((item) => item.id === employeeOrId)
      : getEmployees().find((item) => item.id === employeeOrId.id);

  if (!employee) return null;

  const normalizedType =
    type === "checkIn" ? "check-in" : type === "checkOut" ? "check-out" : type;

  const record: AttendanceRecord = {
    id: generateId(),
    employeeId: employee.id,
    jobNumber: employee.jobNumber,
    employeeName: employee.name,
    type: normalizedType,
    timestamp: new Date().toISOString(),
    lat: 0,
    lng: 0,
    distanceMeters: 0,
    deviceId: employee.deviceId || getDeviceId(),
    ip: getClientIpPlaceholder(),
    qrCode: "MANUAL",
    locationId: employee.locationId || "main",
  };

  addAttendance(record);
  return record;
}
