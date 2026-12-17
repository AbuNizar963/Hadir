import { getBackendApiUrl } from "@/lib/apiUrl";
import {
  getBackendHrLeaveRequests,
  getBackendRequests,
} from "@/lib/backend";
import { countPendingManagerRequests } from "@/lib/manager-request-count-core";

const API_URL = getBackendApiUrl();

async function getDeviceRebindRequests(): Promise<unknown[]> {
  if (!API_URL) {
    throw new Error("عنوان API غير مهيأ.");
  }

  const token =
    typeof window !== "undefined"
      ? localStorage.getItem("hadir.api.token.admin") || ""
      : "";

  const response = await fetch(`${API_URL}/api/device-rebind-requests`, {
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    credentials: "include",
    cache: "no-store",
  });
  const data = await response.json().catch(() => []);

  if (!response.ok) {
    throw new Error(
      String(
        (data as { error?: unknown })?.error ||
          "تعذر تحميل طلبات فك ربط الهاتف",
      ),
    );
  }

  return Array.isArray(data) ? data : [];
}

/**
 * Returns the exact pending-request total represented by the manager requests
 * page: legacy requests, device rebind requests, and HR leave requests.
 * Any source failure rejects the refresh so callers can retain the last
 * verified count rather than showing a misleading zero.
 */
export async function getManagerPendingRequestCount(): Promise<number> {
  const [legacyRequests, deviceRebindRequests, hrLeaveRequests] =
    await Promise.all([
      getBackendRequests("admin"),
      getDeviceRebindRequests(),
      getBackendHrLeaveRequests(undefined, "admin"),
    ]);

  return countPendingManagerRequests({
    legacyRequests,
    deviceRebindRequests,
    hrLeaveRequests,
  });
}
