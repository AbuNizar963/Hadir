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
import {
  clearCloudDataCache,
  migrateLegacyCloudDataCache,
} from "@/lib/cloudDataCache";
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

export async function saveEmployees(
  list: Employee[],
  pins?: Record<string, string>,
): Promise<void> {
  if (!backendEnabled) return;

  const remote = getD1View().employees;
  const retainedIds = new Set(list.map((employee) => employee.id));
  const retainedJobNumbers = new Set(list.map((employee) => employee.jobNumber));
  const removed = remote.filter(
    (employee) =>
      !retainedIds.has(employee.id) &&
      !retainedJobNumbers.has(employee.jobNumber),
  );

  for (const employee of removed) {
    await removeEmployeeFromCloud(employee.id);
  }

  await syncEmployeesToCloud(list, pins);
  await hydrateLocalData();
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
  cacheScopeId?: string;
}

const sessionMemory = new Map<string, unknown>();

function normalizePersistedManagerRole(role: unknown): string {
  if (role === "owner") return "owner";
  if (role === "manager") return "manager";
  if (role === "supervisor") return "supervisor";
  return "manager";
}

function createManagerCacheScopeId(): string {
  if (typeof crypto === "undefined") {
    throw new Error("Secure random generation is unavailable");
  }
  if (typeof crypto.randomUUID === "function") {
    return `manager-cache-${crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const randomId = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `manager-cache-${randomId}`;
}

function readSession<T>(key: string): T | null {
  if (sessionMemory.has(key)) return (sessionMemory.get(key) as T | null) ?? null;
  if (typeof window === "undefined") return null;

  // Employee identity is rehydrated from the authenticated backend session.
  // Never persist employee identifiers, names, or job numbers in browser storage.
  if (key === K.SESSION) {
    try {
      localStorage.removeItem(key);
    } catch {
      // The session remains unavailable until the backend can rehydrate it.
    }
    return null;
  }

  if (key !== K.MANAGER_SESSION) return null;

  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed.role !== "string") return null;

    const legacyAccountId =
      typeof parsed.accountId === "string" ? parsed.accountId.trim() : "";
    const cacheScopeId =
      typeof parsed.cacheScopeId === "string" && parsed.cacheScopeId.trim()
        ? parsed.cacheScopeId.trim()
        : createManagerCacheScopeId();

    // Preserve a valid pre-upgrade offline snapshot while replacing its
    // account identifier with a random, non-identifying cache scope.
    if (!parsed.cacheScopeId && legacyAccountId) {
      migrateLegacyCloudDataCache(legacyAccountId, cacheScopeId);
    }

    const safeSession = {
      loginAt: typeof parsed.loginAt === "string" ? parsed.loginAt : "",
      role: parsed.role,
      name: "الإدارة",
      cacheScopeId,
    };
    const persistedSession = {
      loginAt: safeSession.loginAt,
      role: safeSession.role,
      cacheScopeId: safeSession.cacheScopeId,
    };

    try {
      if (raw !== JSON.stringify(persistedSession)) {
        localStorage.setItem(key, JSON.stringify(persistedSession));
      }
    } catch {
      // The sanitized in-memory identity remains usable when storage is blocked.
    }

    return safeSession as T;
  } catch {
    return null;
  }
}

function writeSession<T>(key: string, value: T | null): void {
  if (typeof window === "undefined") return;

  if (value === null) {
    sessionMemory.delete(key);
    try {
      localStorage.removeItem(key);
    } catch {
      // Logout must continue even when browser storage is unavailable.
    }
    if (key === K.MANAGER_SESSION) clearCloudDataCache();
    return;
  }

  if (key === K.SESSION) {
    sessionMemory.set(key, value);
    try {
      localStorage.removeItem(key);
    } catch {
      // Employee session details remain in memory for the active tab only.
    }
    return;
  }

  if (key === K.MANAGER_SESSION) {
    const session = value as ManagerSession;
    let existing: Record<string, unknown>;
    try {
      const raw = localStorage.getItem(key);
      existing = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      existing = {};
    }

    const cacheScopeId =
      typeof existing.cacheScopeId === "string" && existing.cacheScopeId.trim()
        ? existing.cacheScopeId.trim()
        : createManagerCacheScopeId();
    const persistedRole =
      typeof existing.role === "string" &&
      ["owner", "manager", "supervisor"].includes(existing.role)
        ? existing.role
        : normalizePersistedManagerRole(session.role);
    const persistedLoginAt =
      typeof existing.loginAt === "string" && existing.loginAt
        ? existing.loginAt
        : new Date().toISOString();

    sessionMemory.set(key, { ...session, cacheScopeId });
    try {
      localStorage.setItem(
        key,
        JSON.stringify({
          loginAt: persistedLoginAt,
          role: persistedRole,
          cacheScopeId,
        }),
      );
    } catch {
      // The manager session remains usable in memory; offline restore needs storage.
    }
    return;
  }

  throw new Error("Unsupported session storage key");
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
