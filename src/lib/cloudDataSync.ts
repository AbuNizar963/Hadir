import {
  backendEnabled,
  getBackendAttendance,
  getBackendRequests,
  getBackendAudit,
} from "@/lib/backend";
import { setD1View } from "@/lib/d1View";
import {
  clearCloudDataCache,
  migrateLegacyCloudDataCache,
  readCloudDataCache,
  saveCloudDataCache,
} from "@/lib/cloudDataCache";

const ADMIN_TOKEN_KEY = "hadir.api.token.admin";
const MANAGER_SESSION_KEY = "hadir.manager_session";
const ADMIN_ROLES = new Set(["owner", "manager", "supervisor"]);

type ManagerCacheScope = {
  scopeId: string;
  token: string;
};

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

function currentManagerCacheScope(): ManagerCacheScope | null {
  if (typeof window === "undefined") return null;

  try {
    const token = localStorage.getItem(ADMIN_TOKEN_KEY)?.trim();
    const rawSession = localStorage.getItem(MANAGER_SESSION_KEY);
    if (!token || !rawSession) return null;

    const session = JSON.parse(rawSession) as {
      accountId?: unknown;
      cacheScopeId?: unknown;
      loginAt?: unknown;
      role?: unknown;
    };
    const legacyAccountId =
      typeof session.accountId === "string" ? session.accountId.trim() : "";
    let scopeId =
      typeof session.cacheScopeId === "string" ? session.cacheScopeId.trim() : "";
    const role = typeof session.role === "string" ? session.role : "";

    if (!ADMIN_ROLES.has(role)) return null;

    if (!scopeId) {
      scopeId = createManagerCacheScopeId();
      if (legacyAccountId) {
        migrateLegacyCloudDataCache(legacyAccountId, scopeId);
      }
      localStorage.setItem(
        MANAGER_SESSION_KEY,
        JSON.stringify({
          loginAt: typeof session.loginAt === "string" ? session.loginAt : "",
          role,
          cacheScopeId: scopeId,
        }),
      );
    }

    return { scopeId, token };
  } catch {
    return null;
  }
}

/**
 * Restore only the current authenticated manager's recent cache.
 * The cache uses a random session scope and expires after 24 hours.
 */
export function restoreLocalCloudDataCache(): { cachedAt: string } | null {
  const scope = currentManagerCacheScope();
  if (!scope) return null;

  const cached = readCloudDataCache(scope.scopeId);
  if (!cached) return null;

  setD1View({
    attendance: cached.attendance,
    requests: cached.requests,
    audit: cached.audit,
  });

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("hadir:cloud-data-changed"));
  }

  return { cachedAt: cached.cachedAt };
}

export function getLocalCloudDataCacheInfo(): { cachedAt: string } | null {
  const scope = currentManagerCacheScope();
  if (!scope) return null;

  const cached = readCloudDataCache(scope.scopeId);
  return cached ? { cachedAt: cached.cachedAt } : null;
}

export function clearLocalCloudDataCache(): void {
  clearCloudDataCache();
}

export async function hydrateLocalData() {
  if (!backendEnabled || typeof window === "undefined") return;

  const scopeAtStart = currentManagerCacheScope();

  // This read model includes the manager-only audit endpoint. Employee and
  // anonymous sessions must not trigger privileged hydration attempts.
  if (!scopeAtStart) return;

  try {
    const [attendance, requests, audit] = await Promise.all([
      getBackendAttendance(2000),
      getBackendRequests(),
      getBackendAudit(2000),
    ]);

    const scopeAtCompletion = currentManagerCacheScope();
    if (
      !scopeAtCompletion ||
      scopeAtStart.scopeId !== scopeAtCompletion.scopeId ||
      scopeAtStart.token !== scopeAtCompletion.token
    ) {
      // A manager may have logged out or switched accounts while the reads
      // were in flight. Never repopulate another session's read model.
      return;
    }

    // Update the in-memory read model before optional browser-cache writes.
    setD1View({ attendance, requests, audit });

    // Persist one manager-scoped envelope instead of three unscoped copies.
    // The in-memory snapshot remains usable if browser storage is unavailable.
    if (scopeAtCompletion) {
      const saved = saveCloudDataCache({
        scopeId: scopeAtCompletion.scopeId,
        cachedAt: new Date().toISOString(),
        attendance,
        requests,
        audit,
      });
      if (!saved) {
        console.warn("Hadir scoped offline cache persistence deferred.");
      }
    }

    window.dispatchEvent(new Event("hadir:cloud-data-changed"));
  } catch (error) {
    console.warn("Hadir cloud data hydration deferred:", error);
  }
}
