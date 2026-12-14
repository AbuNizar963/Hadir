import type {
  AttendanceRecord,
  AuditEntry,
  EmployeeRequest,
} from "@/types";

export type CloudDataCacheSnapshot = {
  accountId: string;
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

const CACHE_KEY = "hadir.cloud-data-cache.v1";
const CACHE_SCHEMA_VERSION = 1;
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

function isObjectArray(value: unknown): value is Record<string, unknown>[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        entry !== null && typeof entry === "object" && !Array.isArray(entry),
    )
  );
}

export function saveCloudDataCache(
  snapshot: CloudDataCacheSnapshot,
  storage?: CloudDataCacheStorage,
): boolean {
  const resolved = resolveStorage(storage);
  const accountId = snapshot.accountId.trim();
  const cachedAt = Date.parse(snapshot.cachedAt);

  if (
    !resolved ||
    !accountId ||
    !Number.isFinite(cachedAt) ||
    !isObjectArray(snapshot.attendance) ||
    !isObjectArray(snapshot.requests) ||
    !isObjectArray(snapshot.audit)
  ) {
    return false;
  }

  const stored: StoredCloudDataCache = {
    schemaVersion: CACHE_SCHEMA_VERSION,
    accountId,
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
  accountId: string,
  storage?: CloudDataCacheStorage,
  now = new Date(),
): CloudDataCacheSnapshot | null {
  const resolved = resolveStorage(storage);
  const scope = accountId.trim();
  if (!resolved || !scope) return null;

  try {
    const raw = resolved.getItem(CACHE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<StoredCloudDataCache>;
    if (
      parsed.schemaVersion !== CACHE_SCHEMA_VERSION ||
      parsed.accountId !== scope ||
      typeof parsed.cachedAt !== "string" ||
      !isObjectArray(parsed.attendance) ||
      !isObjectArray(parsed.requests) ||
      !isObjectArray(parsed.audit)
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
      accountId: scope,
      cachedAt: new Date(cachedAtMs).toISOString(),
      attendance: parsed.attendance as AttendanceRecord[],
      requests: parsed.requests as EmployeeRequest[],
      audit: parsed.audit as AuditEntry[],
    };
  } catch {
    return null;
  }
}

export function clearCloudDataCache(
  storage?: CloudDataCacheStorage,
): void {
  const resolved = resolveStorage(storage);
  if (!resolved) return;

  try {
    resolved.removeItem(CACHE_KEY);
    // Remove the legacy split cache as well so logout clears all copies.
    resolved.removeItem("hadir.attendance");
    resolved.removeItem("hadir.requests");
    resolved.removeItem("hadir.audit");
  } catch {
    // Cache cleanup must never prevent logout.
  }
}
