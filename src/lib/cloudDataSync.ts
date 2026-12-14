import {
  backendEnabled,
  getBackendAttendance,
  getBackendRequests,
  getBackendAudit,
} from "@/lib/backend";
import { setD1View } from "@/lib/d1View";
import {
  clearCloudDataCache,
  readCloudDataCache,
  saveCloudDataCache,
} from "@/lib/cloudDataCache";

const ADMIN_TOKEN_KEY = "hadir.api.token.admin";
const MANAGER_SESSION_KEY = "hadir.manager_session";
const ADMIN_ROLES = new Set(["owner", "manager", "supervisor"]);

type ManagerCacheScope = {
  accountId: string;
};

function currentManagerCacheScope(): ManagerCacheScope | null {
  if (typeof window === "undefined") return null;

  try {
    const token = localStorage.getItem(ADMIN_TOKEN_KEY)?.trim();
    const rawSession = localStorage.getItem(MANAGER_SESSION_KEY);
    if (!token || !rawSession) return null;

    const session = JSON.parse(rawSession) as {
      accountId?: unknown;
      role?: unknown;
    };
    const accountId =
      typeof session.accountId === "string" ? session.accountId.trim() : "";
    const role = typeof session.role === "string" ? session.role : "";

    if (!accountId || !ADMIN_ROLES.has(role)) return null;
    return { accountId };
  } catch {
    return null;
  }
}

/**
 * Restore only the current authenticated manager's recent cache.
 * The cache is deliberately scoped to an account and expires after 24 hours.
 */
export function restoreLocalCloudDataCache(): { cachedAt: string } | null {
  const scope = currentManagerCacheScope();
  if (!scope) return null;

  const cached = readCloudDataCache(scope.accountId);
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

  const cached = readCloudDataCache(scope.accountId);
  return cached ? { cachedAt: cached.cachedAt } : null;
}

export function clearLocalCloudDataCache(): void {
  clearCloudDataCache();
}

export async function hydrateLocalData() {
  if (!backendEnabled || typeof window === "undefined") return;

  const scopeAtStart = currentManagerCacheScope();

  try {
    const [attendance, requests, audit] = await Promise.all([
      getBackendAttendance(2000),
      getBackendRequests(),
      getBackendAudit(2000),
    ]);

    const scopeAtCompletion = currentManagerCacheScope();
    if (
      (scopeAtStart?.accountId ?? null) !==
      (scopeAtCompletion?.accountId ?? null)
    ) {
      // A manager may have logged out or switched accounts while the reads
      // were in flight. Never repopulate another session's read model.
      return;
    }

    // Update the in-memory read model before optional browser-cache writes.
    setD1View({ attendance, requests, audit });

    try {
      localStorage.setItem("hadir.attendance", JSON.stringify(attendance));
      localStorage.setItem("hadir.requests", JSON.stringify(requests));
      localStorage.setItem("hadir.audit", JSON.stringify(audit));
    } catch (storageError) {
      // A blocked or full browser storage must not discard the fresh
      // in-memory server snapshot.
      console.warn("Hadir legacy local cache persistence deferred:", storageError);
    }

    if (scopeAtCompletion) {
      const saved = saveCloudDataCache({
        accountId: scopeAtCompletion.accountId,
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
