import type {
  AttendanceRecord,
  AuditEntry,
  EmployeeRequest,
} from "@/types";

export type CloudDataCacheSnapshot = {
  scopeId: string;
  cachedAt: string;
  attendance: AttendanceRecord[];
  requests: EmployeeRequest[];
  audit: AuditEntry[];
};

export interface CloudDataCacheStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const CACHE_KEY = "hadir.cloud-data-cache.v2";
const LEGACY_CACHE_KEY = "hadir.cloud-data-cache.v1";
const CACHE_SCHEMA_VERSION = 2;
export const CLOUD_DATA_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

type StoredCloudDataCache = CloudDataCacheSnapshot & {
  schemaVersion: number;
};

function resolveStorage(
  storage?: CloudDataCacheStorage,
): CloudDataCacheStorage | null {
  if (storage) return storage;
  if (typeof window === "undefined") return null;

  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isAttendanceRecord(value: unknown): value is AttendanceRecord {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.employeeId) &&
    isNonEmptyString(value.jobNumber) &&
    isNonEmptyString(value.employeeName) &&
    (value.type === "check-in" || value.type === "check-out") &&
    isValidTimestamp(value.timestamp) &&
    isFiniteNumber(value.lat) &&
    isFiniteNumber(value.lng) &&
    isFiniteNumber(value.distanceMeters) &&
    isNonEmptyString(value.deviceId) &&
    typeof value.ip === "string" &&
    isNonEmptyString(value.qrCode) &&
    (value.locationId === undefined || typeof value.locationId === "string")
  );
}

function isEmployeeRequest(value: unknown): value is EmployeeRequest {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.employeeId) &&
    isNonEmptyString(value.employeeName) &&
    isNonEmptyString(value.jobNumber) &&
    (value.type === "permission" ||
      value.type === "leave" ||
      value.type === "checkout") &&
    (value.status === "pending" ||
      value.status === "approved" ||
      value.status === "rejected" ||
      value.status === "confirmed") &&
    isValidTimestamp(value.createdAt)
  );
}

const AUDIT_ACTIONS = new Set([
  "login",
  "login-failed",
  "check-in",
  "check-out",
  "device-bound",
  "device-bind",
  "workforce-controls",
  "manager-login",
  "manager-login-failed",
  "supervisor-login",
  "supervisor-login-failed",
  "owner-login",
  "owner-login-failed",
  "admin-login",
  "admin-login-failed",
]);

function isAuditEntry(value: unknown): value is AuditEntry {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    (value.employeeId === null || isNonEmptyString(value.employeeId)) &&
    typeof value.jobNumber === "string" &&
    typeof value.actorName === "string" &&
    typeof value.action === "string" &&
    AUDIT_ACTIONS.has(value.action) &&
    (value.result === "success" || value.result === "rejected") &&
    isValidTimestamp(value.timestamp) &&
    isNonEmptyString(value.deviceId) &&
    typeof value.ip === "string" &&
    (value.lat === undefined || isFiniteNumber(value.lat)) &&
    (value.lng === undefined || isFiniteNumber(value.lng)) &&
    (value.distanceMeters === undefined ||
      isFiniteNumber(value.distanceMeters))
  );
}

function isRecordArray<T>(
  value: unknown,
  validator: (entry: unknown) => entry is T,
): value is T[] {
  return Array.isArray(value) && value.every(validator);
}

function isValidSnapshotData(
  value: Record<string, unknown>,
): value is Record<string, unknown> & {
  attendance: AttendanceRecord[];
  requests: EmployeeRequest[];
  audit: AuditEntry[];
} {
  return (
    isRecordArray(value.attendance, isAttendanceRecord) &&
    isRecordArray(value.requests, isEmployeeRequest) &&
    isRecordArray(value.audit, isAuditEntry)
  );
}

export function saveCloudDataCache(
  snapshot: CloudDataCacheSnapshot,
  storage?: CloudDataCacheStorage,
): boolean {
  const resolved = resolveStorage(storage);
  if (!resolved || !isRecord(snapshot)) return false;

  if (
    typeof snapshot.scopeId !== "string" ||
    typeof snapshot.cachedAt !== "string" ||
    !isValidSnapshotData(snapshot)
  ) {
    return false;
  }

  const scopeId = snapshot.scopeId.trim();
  const cachedAt = Date.parse(snapshot.cachedAt);
  if (!scopeId || !Number.isFinite(cachedAt)) {
    return false;
  }

  const stored: StoredCloudDataCache = {
    schemaVersion: CACHE_SCHEMA_VERSION,
    scopeId,
    cachedAt: new Date(cachedAt).toISOString(),
    attendance: snapshot.attendance,
    requests: snapshot.requests,
    audit: snapshot.audit,
  };

  try {
    // One envelope makes the cache update atomic: readers never combine arrays
    // written at different times after a quota or browser-storage failure.
    resolved.setItem(CACHE_KEY, JSON.stringify(stored));
    return true;
  } catch {
    return false;
  }
}

export function readCloudDataCache(
  scopeId: string,
  storage?: CloudDataCacheStorage,
  now = new Date(),
): CloudDataCacheSnapshot | null {
  const resolved = resolveStorage(storage);
  const scope = scopeId.trim();
  if (!resolved || !scope) return null;

  try {
    const raw = resolved.getItem(CACHE_KEY);
    if (!raw) return null;

    const parsed: unknown = JSON.parse(raw);
    if (
      !isRecord(parsed) ||
      parsed.schemaVersion !== CACHE_SCHEMA_VERSION ||
      parsed.scopeId !== scope ||
      typeof parsed.cachedAt !== "string" ||
      !isValidSnapshotData(parsed)
    ) {
      return null;
    }

    const cachedAtMs = Date.parse(parsed.cachedAt);
    const ageMs = now.getTime() - cachedAtMs;
    if (
      !Number.isFinite(cachedAtMs) ||
      ageMs < -MAX_CLOCK_SKEW_MS ||
      ageMs > CLOUD_DATA_CACHE_MAX_AGE_MS
    ) {
      return null;
    }

    return {
      scopeId: scope,
      cachedAt: new Date(cachedAtMs).toISOString(),
      attendance: parsed.attendance,
      requests: parsed.requests,
      audit: parsed.audit,
    };
  } catch {
    return null;
  }
}

export function migrateLegacyCloudDataCache(
  legacyAccountId: string,
  scopeId: string,
  storage?: CloudDataCacheStorage,
  now = new Date(),
): boolean {
  const resolved = resolveStorage(storage);
  const legacyScope = legacyAccountId.trim();
  const nextScope = scopeId.trim();
  if (!resolved || !legacyScope || !nextScope) return false;

  try {
    const raw = resolved.getItem(LEGACY_CACHE_KEY);
    if (!raw) return false;

    const parsed: unknown = JSON.parse(raw);
    if (
      !isRecord(parsed) ||
      parsed.schemaVersion !== 1 ||
      parsed.accountId !== legacyScope ||
      typeof parsed.cachedAt !== "string" ||
      !isValidSnapshotData(parsed)
    ) {
      resolved.removeItem(LEGACY_CACHE_KEY);
      return false;
    }

    const cachedAtMs = Date.parse(parsed.cachedAt);
    const ageMs = now.getTime() - cachedAtMs;
    if (
      !Number.isFinite(cachedAtMs) ||
      ageMs < -MAX_CLOCK_SKEW_MS ||
      ageMs > CLOUD_DATA_CACHE_MAX_AGE_MS
    ) {
      resolved.removeItem(LEGACY_CACHE_KEY);
      return false;
    }

    const migrated = saveCloudDataCache(
      {
        scopeId: nextScope,
        cachedAt: new Date(cachedAtMs).toISOString(),
        attendance: parsed.attendance,
        requests: parsed.requests,
        audit: parsed.audit,
      },
      resolved,
    );
    if (migrated) resolved.removeItem(LEGACY_CACHE_KEY);
    return migrated;
  } catch {
    return false;
  }
}

export function clearCloudDataCache(
  storage?: CloudDataCacheStorage,
): void {
  const resolved = resolveStorage(storage);
  if (!resolved) return;

  try {
    resolved.removeItem(CACHE_KEY);
    resolved.removeItem(LEGACY_CACHE_KEY);
    // Remove the legacy split cache as well so logout clears all copies.
    resolved.removeItem("hadir.attendance");
    resolved.removeItem("hadir.requests");
    resolved.removeItem("hadir.audit");
  } catch {
    // Cache cleanup must never prevent logout.
  }
}
