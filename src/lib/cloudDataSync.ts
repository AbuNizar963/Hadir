import {
  backendEnabled,
  getBackendAttendance,
  getBackendRequests,
  getBackendAudit,
} from "@/lib/backend";
import { setD1View } from "@/lib/d1View";

export async function hydrateLocalData() {
  if (!backendEnabled || typeof window === "undefined") return;

  try {
    const [attendance, requests, audit] = await Promise.all([
      getBackendAttendance(2000),
      getBackendRequests(),
      getBackendAudit(2000),
    ]);

    // Keep the in-memory read model in sync with the same server snapshot
    // that backs the local cache. Storage readers use D1View in production.
    setD1View({ attendance, requests, audit });

    try {
      localStorage.setItem("hadir.attendance", JSON.stringify(attendance));
      localStorage.setItem("hadir.requests", JSON.stringify(requests));
      localStorage.setItem("hadir.audit", JSON.stringify(audit));
    } catch (storageError) {
      // A blocked or full browser storage must not discard the fresh
      // in-memory server snapshot.
      console.warn("Hadir local cache persistence deferred:", storageError);
    }

    window.dispatchEvent(new Event("hadir:cloud-data-changed"));
  } catch (error) {
    console.warn("Hadir cloud data hydration deferred:", error);
  }
}
