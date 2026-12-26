import { createSingleFlightRequest } from "./employeeProfileRequest";
import { getBackendApiUrl } from "@/lib/apiUrl";
import type {
  AdminAccount,
  Employee,
  AttendanceRecord,
  EmployeeRequest,
  Settings,
  Location,
  EscapeEvent,
} from "@/types";
import {
  getDeviceFingerprint,
  getDeviceId,
  getDeviceLabel,
} from "@/lib/device";
import {
  listPendingAttendanceAttempts,
  removePendingAttendanceAttempt,
  savePendingAttendanceAttempt,
  updatePendingAttendanceAttempt,
  isAttendanceReplayOwner,
} from "@/lib/attendancePendingStore";
import { compressProfileImageDataUrl } from "@/lib/imageCompression";
import { employeeAvatarUrl } from "@/lib/avatarUrl";
import { resolveEmployeeAttendanceLocation } from "@/lib/attendanceLocation";
import { normalizeMainLocationSettings } from "@/lib/mainLocationSettings";
import { recordDiagnostic } from "@/lib/systemDiagnostics";

const API_URL = getBackendApiUrl();
export const backendEnabled = true;
export function getBackendAssetUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return getBackendApiUrl(normalizedPath);
}

export function getBackendCompanyLogoUrl(): string {
  return getBackendAssetUrl("/api/company/logo");
}
export const MAX_AVATAR_BYTES = 10 * 1024 * 1024;
export const MAX_STORED_AVATAR_BYTES = 100 * 1024;
type RoleHint = "admin" | "employee";
const ADMIN_TOKEN_KEY = "hadir.api.token.admin";
const EMPLOYEE_TOKEN_KEY = "hadir.api.token.employee";
const EMPLOYEE_SESSION_KEY = "hadir.session";
const MANAGER_SESSION_KEY = "hadir.manager_session";
const ADMIN_ROLES = new Set(["owner", "manager", "supervisor"]);
function createRequestId(): string {
  try {
    return (
      crypto.randomUUID?.() ||
      `${Date.now()}-${Math.random().toString(36).slice(2)}`
    );
  } catch {
    return String(Date.now());
  }
}
function readStoredJson<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function hasEmployeeSession(): boolean {
  return Boolean(tokenForRole("employee"));
}
function hasManagerSession(): boolean {
  const session = readStoredJson<{ role?: string }>(MANAGER_SESSION_KEY);
  return Boolean(
    tokenForRole("admin") &&
      session?.role &&
      ADMIN_ROLES.has(session.role),
  );
}
function tokenForRole(role: RoleHint): string {
  if (typeof window === "undefined") return "";
  return (
    localStorage.getItem(
      role === "admin" ? ADMIN_TOKEN_KEY : EMPLOYEE_TOKEN_KEY,
    ) || ""
  );
}
function activeRole(): RoleHint | undefined {
  if (hasManagerSession()) return "admin";
  if (hasEmployeeSession()) return "employee";
  return undefined;
}
function token(): string {
  const role = activeRole();
  return role ? tokenForRole(role) : "";
}
function clearRoleSession(role: RoleHint, notifyRealtime = true): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(
    role === "admin" ? ADMIN_TOKEN_KEY : EMPLOYEE_TOKEN_KEY,
  );
  if (role === "admin") localStorage.removeItem(MANAGER_SESSION_KEY);
  else localStorage.removeItem(EMPLOYEE_SESSION_KEY);
  if (notifyRealtime) window.dispatchEvent(new Event("hadir:auth-token-changed"));
}
function persistToken(role: RoleHint, value: string): void {
  if (typeof window === "undefined") return;
  const opposite: RoleHint = role === "admin" ? "employee" : "admin";
  clearRoleSession(opposite, false);
  localStorage.setItem(
    role === "admin" ? ADMIN_TOKEN_KEY : EMPLOYEE_TOKEN_KEY,
    value,
  );
  window.dispatchEvent(new Event("hadir:auth-token-changed"));
}
export function validateAvatarDataUrl(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !value.startsWith("data:image/"))
    throw new Error("صورة الموظف غير صالحة.");
  const comma = value.indexOf(",");
  if (comma < 0) throw new Error("صيغة صورة الموظف غير صالحة.");
  const base64 = value.slice(comma + 1);
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const bytes = Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
  if (bytes > MAX_AVATAR_BYTES)
    throw new Error("حجم صورة الموظف الأصلية يجب ألا يتجاوز 10 ميغابايت.");
  return value;
}
async function prepareAvatar(value: unknown): Promise<string | null> {
  const validated = validateAvatarDataUrl(value);
  if (!validated) return null;
  const compressed = await compressProfileImageDataUrl(validated, {
    maxWidth: 512,
    maxHeight: 512,
    quality: 0.78,
    type: "image/webp",
    maxBytes: MAX_STORED_AVATAR_BYTES,
  });
  const comma = compressed.indexOf(",");
  if (comma < 0) throw new Error("تعذر تجهيز صورة الموظف.");
  const base64 = compressed.slice(comma + 1);
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const bytes = Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
  if (bytes > MAX_STORED_AVATAR_BYTES)
    throw new Error("تعذر ضغط صورة الموظف إلى أقل من 100 كيلوبايت.");
  return compressed;
}
function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw new Error("صيغة الصورة المضغوطة غير صالحة.");
  const header = dataUrl.slice(0, comma);
  const base64 = dataUrl.slice(comma + 1);
  const mime = /^data:([^;]+);base64$/i.exec(header)?.[1] || "image/webp";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mime });
}
function isTransientNetworkError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (!(error instanceof Error)) return false;
  const status = (error as Error & { status?: unknown }).status;
  if (
    typeof status === "number" &&
    (status === 408 || status === 429 || status >= 500)
  )
    return true;
  return (
    error.message === "Failed to fetch" ||
    error.message === "Load failed" ||
    error.message === "NetworkError when attempting to fetch resource." ||
    error.message.startsWith("انتهت مهلة الاتصال بخادم حاضر") ||
    error.message.startsWith("تعذر الاتصال بخادم حاضر (")
  );
}
async function waitForOnline(timeoutMs = 30000): Promise<void> {
  if (
    typeof window === "undefined" ||
    typeof navigator === "undefined" ||
    navigator.onLine !== false
  )
    return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.removeEventListener("online", finish);
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    window.addEventListener("online", finish, { once: true });
  });
}
async function waitForVisible(timeoutMs = 15000): Promise<void> {
  if (typeof document === "undefined" || document.visibilityState === "visible")
    return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      document.removeEventListener("visibilitychange", finish);
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    document.addEventListener("visibilitychange", finish, { once: true });
  });
}
async function request<T>(
  path: string,
  init: RequestInit = {},
  roleHint?: RoleHint,
): Promise<T> {
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && !headers.has("content-type"))
    headers.set("content-type", "application/json");
  const role = roleHint || activeRole();
  const authToken = role ? tokenForRole(role) : token();
  if (authToken) headers.set("authorization", `Bearer ${authToken}`);
  const requestId = createRequestId();
  const startedAt = Date.now();
  const method = String(init.method || "GET").toUpperCase();
  const safePath = path.split(/[?#]/, 1)[0].slice(0, 300);
  headers.set("x-request-id", requestId);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
      credentials: "include",
      cache: "no-store",
    });
    const durationMs = Date.now() - startedAt;
    const responseRequestId = response.headers.get("x-request-id") || requestId;
    if (durationMs >= 5000) {
      recordDiagnostic("warning", "API_SLOW_RESPONSE", "استجاب الخادم ببطء.", undefined, {
        phase: "api.request",
        operation: `${method} ${safePath}`,
        route: window.location.pathname,
        requestId: responseRequestId,
        durationMs,
        httpStatus: response.status,
      });
    }
    const data: unknown = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = data as {
        error?: unknown;
        message?: unknown;
        requestId?: unknown;
        code?: unknown;
      };
      const safeMessage =
        typeof error.error === "string"
          ? error.error
          : typeof error.message === "string"
            ? error.message
            : `فشل الاتصال بالخادم (${response.status})`;
      const requestId =
        typeof error.requestId === "string"
          ? error.requestId
          : response.headers.get("x-request-id");
      const apiError = new Error(
        requestId ? `${safeMessage}\nرمز المتابعة: ${requestId}` : safeMessage,
      ) as Error & { status?: number; requestId?: string; code?: string };
      apiError.status = response.status;
      if (requestId) apiError.requestId = requestId;
      if (typeof error.code === "string") apiError.code = error.code;
      throw apiError;
    }
    return data as T;
  } catch (error) {
    const status = typeof (error as { status?: unknown })?.status === "number"
      ? Number((error as { status: number }).status)
      : undefined;
    const isAbort = error instanceof DOMException && error.name === "AbortError";
    const isNetwork = error instanceof TypeError ||
      (error instanceof Error &&
        (error.message === "Failed to fetch" ||
          error.message === "Load failed" ||
          error.message === "NetworkError when attempting to fetch resource."));
    const isActionableHttpFailure = status === 401 || status === 403 || status === 408 || status === 409 || status === 429 || (status !== undefined && status >= 500);
    if (isAbort || isNetwork || isActionableHttpFailure) {
      recordDiagnostic(
        status === 401 || status === 403 || status === 408 || status === 409 || status === 429 ? "warning" : "error",
        isAbort || status === 408 ? "API_REQUEST_TIMEOUT" : isNetwork ? "API_NETWORK_UNAVAILABLE" : status !== undefined && status >= 500 ? "API_SERVER_ERROR" : `API_HTTP_${status}`,
        isAbort ? "انتهت مهلة طلب الخادم." : isNetwork ? "تعذر الوصول إلى خادم حاضر." : "رفض الخادم إكمال الطلب.",
        error,
        {
          phase: "api.request",
          operation: `${method} ${safePath}`,
          route: window.location.pathname,
          requestId: (error as { requestId?: string })?.requestId || requestId,
          durationMs: Date.now() - startedAt,
          httpStatus: status,
        },
      );
    }
    if (isAbort)
      throw new Error(
        "انتهت مهلة الاتصال بخادم حاضر. سيتم إعادة المحاولة تلقائيًا عند عودة الاتصال.",
        { cause: error },
      );
    if (isNetwork)
      throw new Error(
        `تعذر الاتصال بخادم حاضر (${API_URL}). تحقق من اتصال الإنترنت وCloudflare Worker.`,
        { cause: error },
      );
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}
export function getBackendDailyStatus<T>(day: string): Promise<T> {
  const normalizedDay = String(day || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalizedDay)) {
    return Promise.reject(new Error("تاريخ الدوام غير صالح."));
  }

  return request<T>(
    `/api/manager/daily-status?date=${encodeURIComponent(normalizedDay)}`,
    { method: "GET" },
  );
}

async function requestWithRetry<T>(
  path: string,
  init: RequestInit = {},
  attempts = 5,
  roleHint?: RoleHint,
): Promise<T> {
  let lastError: unknown;
  const method = String(init.method || "GET").toUpperCase();
  const retryableMethod =
    method === "GET" || method === "HEAD" || method === "OPTIONS";
  const maxAttempts = retryableMethod ? Math.max(1, attempts) : 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await waitForOnline();
      await waitForVisible();
      return await request<T>(path, init, roleHint);
    } catch (error) {
      lastError = error;
      if (!isTransientNetworkError(error) || attempt >= maxAttempts) break;

      const baseDelay = Math.min(8000, 750 * 2 ** (attempt - 1));
      const jitter = Math.floor(Math.random() * 350);
      await new Promise((resolve) =>
        window.setTimeout(resolve, baseDelay + jitter),
      );
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("تعذر الاتصال بخادم حاضر.");
}
/** Authenticated GET used by additive feature clients (enterprise reports). */
export async function backendGet<T>(
  path: string,
  roleHint?: RoleHint,
): Promise<T> {
  return requestWithRetry<T>(path, { method: "GET" }, 3, roleHint);
}

async function uploadEmployeeAvatar(
  employeeId: string,
  dataUrl: string,
): Promise<{ key: string; size: number }> {
  const blob = dataUrlToBlob(dataUrl);
  if (
    blob.type !== "image/webp" ||
    blob.size <= 0 ||
    blob.size > MAX_STORED_AVATAR_BYTES
  )
    throw new Error("صورة الموظف يجب أن تكون WebP وأقل من 100 كيلوبايت.");
  const form = new FormData();
  form.append("file", blob, "avatar.webp");
  return requestWithRetry<{ key: string; size: number }>(
    `/api/employees/${encodeURIComponent(employeeId)}/avatar`,
    { method: "POST", body: form },
    3,
    "admin",
  );
}
async function deleteEmployeeAvatar(employeeId: string): Promise<void> {
  await requestWithRetry<{ ok: boolean }>(
    `/api/employees/${encodeURIComponent(employeeId)}/avatar`,
    { method: "DELETE" },
    3,
    "admin",
  );
}
export async function backendLogin(username: string, password: string) {
  const data = await requestWithRetry<{
    token: string;
    user: AdminAccount;
    kind: "admin" | "employee";
  }>(
    "/api/auth/login",
    {
      method: "POST",
      body: JSON.stringify({ username: username.trim(), password }),
    },
    3,
  );
  if (data.kind !== "admin") throw new Error("هذا الحساب موظف وليس حساب إدارة");
  persistToken("admin", data.token);
  return data.user;
}
export async function backendEmployeeLogin(username: string, password: string) {
  if (typeof window === "undefined")
    throw new Error("تسجيل الدخول متاح من المتصفح فقط.");
  const deviceId = getDeviceId();
  const fingerprint = await getDeviceFingerprint();
  const data = await requestWithRetry<{
    token: string;
    user: Employee;
    kind: "admin" | "employee";
  }>(
    "/api/auth/login",
    {
      method: "POST",
      body: JSON.stringify({
        username: username.trim(),
        password,
        deviceId,
        deviceLabel: getDeviceLabel(),
        deviceFingerprint: fingerprint,
      }),
    },
    3,
  );
  if (data.kind !== "employee")
    throw new Error("هذا الحساب إداري وليس حساب موظف");
  persistToken("employee", data.token);
  return data.user;
}
export async function registerEmployeePasskey() {
  const options = await request<any>(
    "/api/device/passkey/registration/options",
    {},
    "employee",
  );
  const { startRegistration } = await import("@simplewebauthn/browser");
  const credential = await startRegistration({ optionsJSON: options });
  return request<{ verified: boolean }>(
    "/api/device/passkey/registration/verify",
    { method: "POST", body: JSON.stringify(credential) },
    "employee",
  );
}
export async function getEmployeeDeviceStatus() {
  return request<{
    bound: boolean;
    passkeyCount: number;
    deviceLabel: string | null;
  }>("/api/device/status", {}, "employee");
}
export async function bootstrapBackend() {
  const data = await requestWithRetry<{ token: string; bootstrap: boolean }>(
    "/api/bootstrap",
  );
  if (!data.bootstrap) throw new Error("تم إعداد حساب المالك مسبقًا");
  persistToken("admin", data.token);
  return data;
}
export async function createBootstrapOwner(input: {
  name: string;
  username: string;
  password: string;
}) {
  const data = await requestWithRetry<{
    token: string;
    user: AdminAccount;
    kind: "admin";
  }>("/api/bootstrap/owner", { method: "POST", body: JSON.stringify(input) });
  persistToken("admin", data.token);
  return data.user;
}
export async function backendLogout(role?: RoleHint) {
  const resolved = role || activeRole();
  if (!resolved) return;
  try {
    await requestWithRetry<{ ok: boolean }>(
      "/api/auth/logout",
      { method: "POST", body: JSON.stringify({}) },
      2,
      resolved,
    );
  } finally {
    clearRoleSession(resolved);
  }
}
export async function backendMe() {
  const role = activeRole();
  return requestWithRetry<{ user: AdminAccount | Employee }>(
    "/api/me",
    {},
    5,
    role,
  );
}
export async function getBackendAdmins() {
  const admins = await request<
    Array<{
      id: string;
      username: string;
      name: string;
      role: "owner" | "manager" | "supervisor";
      active: boolean | number | string;
      createdAt: string;
    }>
  >("/api/admins", {}, "admin");

  return admins.map((admin) => ({
    ...admin,
    active: admin.active === true || admin.active === 1 || admin.active === "1",
  }));
}
export async function createBackendAdmin(input: {
  name: string;
  username: string;
  password: string;
  role: "manager" | "supervisor";
}) {
  return requestWithRetry<{ ok: boolean }>(
    "/api/admins",
    { method: "POST", body: JSON.stringify(input) },
    3,
    "admin",
  );
}
export async function updateBackendAdmin(
  id: string,
  input: { name?: string; active?: boolean; password?: string },
) {
  return requestWithRetry<{ ok: boolean }>(
    `/api/admins/${encodeURIComponent(id)}`,
    { method: "PATCH", body: JSON.stringify(input) },
    3,
    "admin",
  );
}
export async function deleteBackendAdmin(id: string) {
  return requestWithRetry<{ ok: boolean }>(
    `/api/admins/${encodeURIComponent(id)}`,
    { method: "DELETE" },
    3,
    "admin",
  );
}
export async function resetBackendEmployeeDevice(id: string) {
  return requestWithRetry<{ ok: boolean }>(
    `/api/employees/${encodeURIComponent(id)}/device`,
    { method: "DELETE" },
    3,
    "admin",
  );
}
export async function getBackendAttendance(limit = 500) {
  const role = activeRole();
  if (role === "admin") {
    const audit = await request<any[]>(
      `/api/audit?limit=${Math.min(limit, 2000)}`,
      {},
      "admin",
    );
    return audit
      .filter(
        (row) =>
          row.result === "success" &&
          (row.action === "check-in" || row.action === "check-out") &&
          row.employeeId,
      )
      .map((row) => ({
        id: String(row.id),
        employeeId: String(row.employeeId),
        jobNumber: String(row.jobNumber || ""),
        employeeName: String(row.actorName || ""),
        type: row.action as "check-in" | "check-out",
        timestamp: String(row.timestamp),
        lat: Number(row.lat || 0),
        lng: Number(row.lng || 0),
        distanceMeters: Number(row.distanceMeters || 0),
        deviceId: String(row.deviceId || ""),
        ip: String(row.ip || ""),
        qrCode: "",
        locationId: undefined,
      })) as AttendanceRecord[];
  }
  return request<AttendanceRecord[]>(
    `/api/attendance?limit=${Math.min(limit, 2000)}`,
    {},
    role,
  );
}
export async function createAttendanceChallenge(input: {
  type: "check-in" | "check-out";
  lat: number;
  lng: number;
  qrCode: string;
  deviceId?: string;
}) {
  const deviceId = input.deviceId?.trim() || getDeviceId();
  return requestWithRetry<{
    ok: boolean;
    challengeId: string;
    expiresAt: string;
    expiresInSeconds?: number;
  }>(
    "/api/attendance/challenge",
    {
      method: "POST",
      headers: { "x-device-id": deviceId },
      body: JSON.stringify({ ...input, deviceId }),
    },
    3,
    "employee",
  );
}
export type AttendanceReplaySummary = {
  confirmed: number;
  expired: number;
  needsReview: number;
  pending: number;
};

export async function replayPendingAttendance(
  employeeId: string,
): Promise<AttendanceReplaySummary> {
  const summary: AttendanceReplaySummary = {
    confirmed: 0,
    expired: 0,
    needsReview: 0,
    pending: 0,
  };
  const scope = employeeId.trim();
  if (!scope) return summary;

  const attempts = listPendingAttendanceAttempts(scope);
  if (!attempts.length) return summary;

  summary.expired = attempts.filter(
    (attempt) => attempt.status === "expired",
  ).length;
  summary.needsReview = attempts.filter(
    (attempt) => attempt.status === "needs-review",
  ).length;

  if (
    typeof window === "undefined" ||
    typeof navigator === "undefined" ||
    navigator.onLine === false
  ) {
    summary.pending = attempts.filter(
      (attempt) => attempt.status === "pending",
    ).length;
    return summary;
  }

  const ownsActiveSession = () =>
    isAttendanceReplayOwner(
      scope,
      readStoredJson<{ employeeId?: string }>(EMPLOYEE_SESSION_KEY)?.employeeId,
    );

  if (!ownsActiveSession()) {
    summary.pending = attempts.filter(
      (attempt) => attempt.status === "pending",
    ).length;
    return summary;
  }

  for (let index = 0; index < attempts.length; index += 1) {
    const attempt = attempts[index];
    if (attempt.status !== "pending") continue;

    // The employee may have logged out or another employee may have signed in
    // while an earlier replay request was in flight. Re-check immediately
    // before each request so a shared device never submits A's queue as B.
    if (!ownsActiveSession()) {
      summary.pending += attempts
        .slice(index)
        .filter((pending) => pending.status === "pending").length;
      break;
    }

    if (attempt.deviceId !== getDeviceId()) {
      updatePendingAttendanceAttempt(
        scope,
        attempt.challengeId,
        "needs-review",
      );
      summary.needsReview += 1;
      continue;
    }

    try {
      const result = await request<{
        ok: boolean;
        record?: AttendanceRecord;
        replayed?: boolean;
      }>(
        "/api/attendance",
        {
          method: "POST",
          headers: { "x-device-id": attempt.deviceId },
          body: JSON.stringify({
            challengeId: attempt.challengeId,
            type: attempt.type,
          }),
        },
        "employee",
      );

      if (result?.ok && result.record) {
        removePendingAttendanceAttempt(scope, attempt.challengeId);
        summary.confirmed += 1;
      } else {
        updatePendingAttendanceAttempt(
          scope,
          attempt.challengeId,
          "needs-review",
        );
        summary.needsReview += 1;
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : String(error || "");
      const status = (error as Error & { status?: number }).status;
      if (isTransientNetworkError(error)) {
        summary.pending += 1;
        continue;
      }
      if (
        status === 401 ||
        /غير مصرح|unauthorized|تسجيل الدخول|انتهت صلاحية الجلسة|جلسة غير صالحة/i.test(
          message,
        )
      ) {
        summary.pending += 1;
        continue;
      }
      if (
        status === 404 ||
        status === 410 ||
        /انتهت صلاحية التحقق|رمز التحقق غير موجود أو انتهت صلاحيته|challenge.*expired/i.test(
          message,
        )
      ) {
        updatePendingAttendanceAttempt(scope, attempt.challengeId, "expired");
        summary.expired += 1;
        continue;
      }

      updatePendingAttendanceAttempt(
        scope,
        attempt.challengeId,
        "needs-review",
      );
      summary.needsReview += 1;
    }
  }

  return summary;
}

export async function createBackendAttendance(
  record: Omit<AttendanceRecord, "id" | "ip"> & { challengeId?: string },
) {
  const deviceId = record.deviceId?.trim() || getDeviceId();
  const payload = { ...record, deviceId };
  const submit = (value: typeof payload) =>
    requestWithRetry<{
      ok: boolean;
      record?: AttendanceRecord;
      replayed?: boolean;
    }>(
      "/api/attendance",
      {
        method: "POST",
        headers: { "x-device-id": deviceId },
        body: JSON.stringify(value),
      },
      3,
      "employee",
    );
  try {
    return await submit(payload);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error || "");
    const requiresChallenge =
      /تحقق\s*الحضور\s*(مطلوب|ضروري)|attendance\s*verification\s*(required|needed)/i.test(
        reason,
      );
    if (!requiresChallenge) throw error;

    const challenge = await createAttendanceChallenge({
      type: record.type,
      lat: record.lat,
      lng: record.lng,
      qrCode: record.qrCode,
      deviceId,
    });
    if (!challenge?.ok || !challenge.challengeId)
      throw new Error("تعذر إنشاء تحقق الحضور. أعد المحاولة.", { cause: error });

    const employeeId = String(record.employeeId || "").trim();
    const pendingSaved = savePendingAttendanceAttempt(employeeId, {
      challengeId: challenge.challengeId,
      type: record.type,
      deviceId,
      createdAt: new Date().toISOString(),
    });
    const challengedPayload = {
      ...payload,
      challengeId: challenge.challengeId,
    };
    const expiresAt = Date.parse(String(challenge.expiresAt || ""));
    let lastError: unknown;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const result = await submit(challengedPayload);
        removePendingAttendanceAttempt(employeeId, challenge.challengeId);
        return result;
      } catch (submitError) {
        lastError = submitError;
        const message =
          submitError instanceof Error
            ? submitError.message
            : String(submitError || "");

        if (!isTransientNetworkError(submitError)) {
          const statusCode = (submitError as Error & { status?: number })
            .status;
          if (pendingSaved && statusCode !== 401) {
            const status =
              /انتهت صلاحية التحقق|رمز التحقق غير موجود أو انتهت صلاحيته/i.test(
                message,
              )
                ? "expired"
                : /غير مصرح|unauthorized|تسجيل الدخول|انتهت صلاحية الجلسة/i.test(
                      message,
                    )
                  ? "pending"
                  : "needs-review";
            if (status !== "pending") {
              updatePendingAttendanceAttempt(
                employeeId,
                challenge.challengeId,
                status,
              );
            }
          }
          throw submitError;
        }

        if (
          attempt > 0 ||
          !Number.isFinite(expiresAt) ||
          Date.now() + 1000 >= expiresAt
        ) {
          if (!pendingSaved) {
            throw new Error(
              "تعذر تأكيد تسجيل الحضور، كما تعذر حفظ محاولة الاستعادة محلياً. ابقَ متصلاً وأعد المحاولة.",
              { cause: submitError },
            );
          }
          throw new Error(
            "تعذر تأكيد تسجيل الحضور بسبب انقطاع الاتصال. ستتم محاولة استعادته تلقائياً عند عودة الاتصال.",
            { cause: submitError },
          );
        }
        await new Promise((resolve) => window.setTimeout(resolve, 500));
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("تعذر تأكيد تسجيل الحضور.");
  }
}
export type NotificationPreferenceRole =
  | "employee"
  | "manager"
  | "supervisor"
  | "owner";

export type BackendNotificationRule = {
  eventKey:
    | "shift_reminder"
    | "missing_checkout"
    | "employee_absence"
    | "attendance_anomaly"
    | "correction_request"
    | "request_decision"
    | "roster_approval_late";
  enabled: boolean;
  recipients: NotificationPreferenceRole[];
  leadMinutes: number;
  graceMinutes: number;
  deadlineTime: string;
};

export async function getBackendNotificationSettings() {
  return request<{ rules: BackendNotificationRule[] }>(
    "/api/notification-settings",
    {},
    "admin",
  );
}

export async function saveBackendNotificationSettings(
  rules: BackendNotificationRule[],
) {
  return request<{ ok: true; savedAt: string; rules: BackendNotificationRule[] }>(
    "/api/notification-settings",
    { method: "PUT", body: JSON.stringify({ rules }) },
    "admin",
  );
}

export async function getBackendRequests(role?: RoleHint) {
  return request<EmployeeRequest[]>("/api/requests", {}, role || activeRole());
}
export async function createBackendRequest(
  input: Omit<EmployeeRequest, "id" | "status" | "createdAt">,
) {
  return requestWithRetry<{ ok: boolean }>(
    "/api/requests",
    { method: "POST", body: JSON.stringify(input) },
    3,
    "employee",
  );
}
export async function updateBackendRequest(
  id: string,
  status: "approved" | "rejected",
) {
  return requestWithRetry<{ ok: boolean }>(
    `/api/requests/${encodeURIComponent(id)}`,
    { method: "PATCH", body: JSON.stringify({ status }) },
    3,
    "admin",
  );
}
export type HrLeaveType = {
  id: string;
  code: string;
  name: string;
  unit: "day" | "hour";
  paid: number;
  defaultEntitlementMinutes: number;
  minRequestMinutes: number;
  maxRequestMinutes: number | null;
  requiresAttachment: number;
  active: number;
};
export type HrLeaveBalance = {
  employee_id: string;
  leave_type_id: string;
  period_start: string;
  period_end: string;
  opening_minutes: number;
  accrued_minutes: number;
  consumed_minutes: number;
  restored_minutes: number;
  closing_minutes: number;
  version: number;
};
export type HrLeaveRequest = {
  id: string;
  employee_id: string;
  leave_type_id: string;
  start_at: string;
  end_at: string;
  requested_minutes: number;
  reason: string;
  status: string;
  created_at: string;
  approved_at?: string | null;
  completed_at?: string | null;
  actual_return_at?: string | null;
  effective_end_at?: string | null;
};
export type HrLeaveAttachment = {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  uploadedBy: string;
  createdAt: string;
  expiresAt?: string | null;
};
export type BackendOrganizationalReference = {
  organizations: Array<{
    id: string;
    code: string;
    name: string;
    timezone: string;
    active: number;
  }>;
  branches: Array<{
    id: string;
    organizationId: string;
    code: string;
    name: string;
    active: number;
  }>;
  departments: Array<{
    id: string;
    organizationId: string;
    branchId: string | null;
    code: string;
    name: string;
    active: number;
  }>;
  policies: Array<{
    id: string;
    organizationId: string;
    branchId: string | null;
    departmentId: string | null;
    version: string;
    effectiveFrom: string;
    active: number;
  }>;
};

export async function getBackendOrganizationalReference() {
  return request<BackendOrganizationalReference>(
    "/api/organizational-reference",
    {},
    "admin",
  );
}

export async function updateBackendOrganizationalReference(
  entity: "organization" | "branch" | "department",
  id: string,
  input: { name?: string; code?: string; timezone?: string; active?: boolean },
) {
  return request<{
    entity: string;
    id: string;
    updated: boolean;
    active: number;
  }>(
    `/api/organizational-reference/${entity}/${encodeURIComponent(id)}`,
    { method: "PATCH", body: JSON.stringify(input) },
    "admin",
  );
}

export async function createBackendOrganizationalReference(input: {
  entity: "organization" | "branch" | "department";
  code: string;
  name: string;
  organizationId?: string;
  branchId?: string | null;
  timezone?: string;
}) {
  return request<{ entity: string; id: string; code: string; name: string }>(
    "/api/organizational-reference",
    { method: "POST", body: JSON.stringify(input) },
    "admin",
  );
}

export type BackendAttendancePolicy = {
  version: string;
  graceMinutes: number;
  earlyLeaveGraceMinutes: number;
  overtimeGraceMinutes: number;
  rounding: { mode: "NONE" | "NEAREST"; stepMinutes: number };
  maxShiftMinutes: number;
  absenceAfterMinutes: number;
  nightWindow: { start: string; end: string };
  minimumOvertimeMinutes: number;
  maximumOvertimeMinutes: number;
  autoApprove: boolean;
};

export type BackendEnterprisePolicy = {
  id: string;
  organizationId: string;
  branchId: string | null;
  departmentId: string | null;
  version: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  policy: BackendAttendancePolicy | null;
};

export async function getBackendEnterprisePolicies(date?: string) {
  const query = date ? `?date=${encodeURIComponent(date)}` : "";
  return request<{
    policies: BackendEnterprisePolicy[];
    effectiveDate: string | null;
  }>(`/api/enterprise/policies${query}`, {}, "admin");
}

export async function createBackendEnterprisePolicy(input: {
  organizationId: string;
  branchId?: string | null;
  departmentId?: string | null;
  version: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  reason: string;
  policy: BackendAttendancePolicy;
}) {
  return request<BackendEnterprisePolicy>(
    "/api/enterprise/policies",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    "admin",
  );
}

export type DailyRosterAssignment = {
  id: string;
  rosterDate: string;
  specialty: string;
  employeeId: string;
  employeeName?: string | null;
  jobNumber?: string | null;
  jobRole?: string | null;
  position: string;
  phone: string;
  notes: string;
  sortOrder: number;
};

export type DailyRosterTemplate = {
  specialty: string;
  configJson: string;
  updatedAt?: string;
};

export type DailyRosterIssuedDocument = {
  id: number;
  documentNumber: string;
  month: string;
  specialty: string;
  snapshotJson: string;
  issuedAt: string;
  issuedBy: string;
  cancelledAt?: string | null;
  cancelledBy?: string | null;
};

export async function getBackendDailyRosterEligibility(
  month: string,
  employeeIds: string[],
): Promise<Record<string, string[]>> {
  const uniqueIds = Array.from(
    new Set(employeeIds.map((id) => String(id || "").trim()).filter(Boolean)),
  );
  const eligibleDates: Record<string, string[]> = {};
  // Keep each CPU-intensive monthly schedule calculation bounded. The
  // backend performs the month expansion once per employee, and small batches
  // prevent a large directory from exceeding the Worker invocation CPU limit.
  const batchSize = 4;
  const batchConcurrency = 2;

  for (
    let offset = 0;
    offset < uniqueIds.length;
    offset += batchSize * batchConcurrency
  ) {
    const batches = Array.from(
      {
        length: Math.min(
          batchConcurrency,
          Math.ceil((uniqueIds.length - offset) / batchSize),
        ),
      },
      (_, index) =>
        uniqueIds.slice(
          offset + index * batchSize,
          offset + (index + 1) * batchSize,
        ),
    );
    const results = await Promise.all(
      batches.map((employeeIdsBatch) =>
        request<{
          month: string;
          eligibleDates: Record<string, string[]>;
        }>(
          "/api/enterprise/rosters/daily/eligibility",
          {
            method: "POST",
            body: JSON.stringify({ month, employeeIds: employeeIdsBatch }),
          },
          "admin",
        ),
      ),
    );
    for (const result of results) {
      Object.assign(eligibleDates, result.eligibleDates);
    }
  }

  return eligibleDates;
}

export async function getBackendDailyRoster(month: string, specialty = "") {
  const query = new URLSearchParams({ month });
  if (specialty) query.set("specialty", specialty);
  return request<{
    month: string;
    assignments: DailyRosterAssignment[];
    templates: DailyRosterTemplate[];
    documents?: DailyRosterIssuedDocument[];
    cancelledDocuments?: DailyRosterIssuedDocument[];
    documentsReady?: boolean;
    cancellationReady?: boolean;
  }>(`/api/enterprise/rosters/daily?${query.toString()}`, {}, "admin");
}

export async function cancelBackendDailyRosterDocument(documentId: number) {
  return request<{ ok: true; cancelled: true; documentId: number }>(
    `/api/enterprise/rosters/daily/documents/${encodeURIComponent(String(documentId))}/cancel`,
    { method: "POST", body: JSON.stringify({}) },
    "admin",
  );
}

export async function issueBackendDailyRosterDocument(input: {
  month: string;
  specialty?: string;
  specialties?: string[];
  assignments?: Array<{
    rosterDate: string;
    specialty?: string;
    employeeId: string;
  }>;
  dailyPages?: boolean;
  template: Record<string, unknown>;
  branding: Record<string, unknown>;
}) {
  return request<{ ok: true; document: DailyRosterIssuedDocument }>(
    "/api/enterprise/rosters/daily/documents",
    { method: "POST", body: JSON.stringify(input) },
    "admin",
  );
}

export type BackendDailyRosterApproval = {
  month: string;
  status: "draft" | "pending" | "approved" | "rejected";
  stale: boolean;
  assignmentCount: number;
  specialties: string[];
  deadlineAt: string;
  submittedAt: string | null;
  approvedAt: string | null;
  rejectedAt: string | null;
  rejectionReason: string;
};

export async function getBackendDailyRosterApproval(
  month: string,
  specialties: string[] = [],
) {
  const query = new URLSearchParams({ month });
  if (specialties.length) query.set("specialties", JSON.stringify(specialties));
  return request<BackendDailyRosterApproval>(
    `/api/enterprise/rosters/daily/approval?${query.toString()}`,
    {},
    "admin",
  );
}

export async function submitBackendDailyRosterForApproval(
  month: string,
  specialties: string[],
) {
  return request<{ ok: true; status: "pending"; deadlineAt: string }>(
    "/api/enterprise/rosters/daily/approval/submit",
    { method: "POST", body: JSON.stringify({ month, specialties }) },
    "admin",
  );
}

export async function approveBackendDailyRoster(month: string) {
  return request<{ ok: true; status: "approved"; approvedAt: string }>(
    "/api/enterprise/rosters/daily/approval/approve",
    { method: "POST", body: JSON.stringify({ month }) },
    "admin",
  );
}

export async function rejectBackendDailyRoster(month: string, reason: string) {
  return request<{ ok: true; status: "rejected"; rejectedAt: string }>(
    "/api/enterprise/rosters/daily/approval/reject",
    { method: "POST", body: JSON.stringify({ month, reason }) },
    "admin",
  );
}

export async function saveBackendDailyRosterAssignment(input: {
  id?: string;
  rosterDate?: string;
  specialty: string;
  employeeId?: string;
  position?: string;
  phone?: string;
  notes?: string;
  sortOrder?: number;
  template?: Record<string, unknown>;
}) {
  return request<{
    ok: true;
    id: string;
    rosterDate: string;
    specialty: string;
    employeeId: string;
  }>(
    "/api/enterprise/rosters/daily",
    { method: "PUT", body: JSON.stringify(input) },
    "admin",
  );
}

export async function deleteBackendDailyRosterAssignment(input: {
  rosterDate: string;
  specialty: string;
  employeeId: string;
}) {
  const query = new URLSearchParams(input);
  return request<{ ok: true }>(
    `/api/enterprise/rosters/daily?${query.toString()}`,
    { method: "DELETE" },
    "admin",
  );
}

export async function saveBackendDailyRosterMonth(input: {
  month: string;
  specialty?: string;
  specialties?: string[];
  assignments: Array<{
    rosterDate: string;
    specialty?: string;
    employeeId: string;
    position?: string;
    phone?: string;
    notes?: string;
    sortOrder?: number;
  }>;
  deleteAssignments?: Array<{
    rosterDate: string;
    specialty: string;
    employeeId: string;
  }>;
  template?: Record<string, unknown>;
}) {
  return request<{ ok: true; atomic?: boolean; month: string; specialty: string; count: number }>(
    "/api/enterprise/rosters/daily",
    { method: "PUT", body: JSON.stringify(input) },
    "admin",
  );
}

export type HrLeaveReport = {
  period: { from: string; to: string };
  generatedAt: string;
  truncated: boolean;
  summary: {
    requests: number;
    pending: number;
    approved: number;
    completed: number;
    earlyReturned: number;
    returnedForEdit: number;
    rejected: number;
    cancelled: number;
    requestedMinutes: number;
    balanceRows: number;
    closingBalanceMinutes: number;
    accruedMinutes: number;
    consumedMinutes: number;
    restoredMinutes: number;
    permissionIntervals: number;
    approvedPermissionIntervals: number;
    pendingPermissionIntervals: number;
    rejectedPermissionIntervals: number;
    permissionMinutes: number;
  };
  requests: Array<Record<string, any>>;
  balances: Array<Record<string, any>>;
  movements: Array<Record<string, any>>;
  permissions: Array<Record<string, any>>;
};

export async function getBackendHrLeaveReport(
  from: string,
  to: string,
  employeeId?: string,
  leaveTypeId?: string,
) {
  const query = new URLSearchParams({ from, to });
  if (employeeId) query.set("employeeId", employeeId);
  if (leaveTypeId) query.set("leaveTypeId", leaveTypeId);
  return request<HrLeaveReport>(
    `/api/hr/reports/leave?${query.toString()}`,
    {},
    "admin",
  );
}

export async function getBackendHrLeaveTypes(
  roleHint: RoleHint = activeRole() || "employee",
) {
  return request<HrLeaveType[]>("/api/hr/leave-types", {}, roleHint);
}
export async function getBackendHrLeaveBalances(employeeId?: string) {
  const query = employeeId
    ? `?employeeId=${encodeURIComponent(employeeId)}`
    : "";
  return request<HrLeaveBalance[]>(
    `/api/hr/leave-balances${query}`,
    {},
    "employee",
  );
}
export async function getBackendHrLeaveRequests(
  employeeId?: string,
  roleHint: RoleHint = activeRole() || "employee",
) {
  const query = employeeId
    ? `?employeeId=${encodeURIComponent(employeeId)}`
    : "";
  return request<HrLeaveRequest[]>(
    `/api/hr/leave-requests${query}`,
    {},
    roleHint,
  );
}

export async function getBackendHrLeaveAttachments(
  requestId: string,
  roleHint: RoleHint = activeRole() || "employee",
) {
  return request<HrLeaveAttachment[]>(
    `/api/hr/leave-requests/${encodeURIComponent(requestId)}/attachments`,
    {},
    roleHint,
  );
}

export async function uploadBackendHrLeaveAttachment(
  requestId: string,
  file: File,
  roleHint: RoleHint = activeRole() || "employee",
) {
  const form = new FormData();
  const extension = file.name.split(".").pop()?.toLowerCase() || "";
  const fallbackTypes: Record<string, string> = {
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  };
  const contentType = file.type || fallbackTypes[extension] || "";
  if (!contentType) throw new Error("نوع الملف غير مدعوم.");
  const uploadFile = file.type
    ? file
    : new File([file], file.name, { type: contentType });
  form.set("file", uploadFile);
  return requestWithRetry<{
    ok: boolean;
    id: string;
    fileName: string;
    contentType: string;
    sizeBytes: number;
    sha256: string;
  }>(
    `/api/hr/leave-requests/${encodeURIComponent(requestId)}/attachments`,
    { method: "POST", body: form },
    1,
    roleHint,
  );
}

export async function downloadBackendHrLeaveAttachment(
  requestId: string,
  attachmentId: string,
  roleHint: RoleHint = activeRole() || "employee",
) {
  const role = roleHint || activeRole();
  const authToken = role ? tokenForRole(role) : token();
  const response = await fetch(
    `${API_URL}/api/hr/leave-requests/${encodeURIComponent(requestId)}/attachments/${encodeURIComponent(attachmentId)}`,
    {
      headers: authToken ? { authorization: `Bearer ${authToken}` } : {},
      credentials: "include",
      cache: "no-store",
    },
  );
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(
      typeof data?.error === "string"
        ? data.error
        : `فشل تنزيل المرفق (${response.status})`,
    );
  }
  return response.blob();
}

export async function deleteBackendHrLeaveAttachment(
  requestId: string,
  attachmentId: string,
  roleHint: RoleHint = activeRole() || "employee",
) {
  return requestWithRetry<{ ok: boolean }>(
    `/api/hr/leave-requests/${encodeURIComponent(requestId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { method: "DELETE" },
    1,
    roleHint,
  );
}
export async function createBackendHrLeaveRequest(input: {
  leaveTypeId: string;
  startAt: string;
  endAt: string;
  requestedMinutes: number;
  reason: string;
}) {
  return requestWithRetry<{ ok: boolean; id: string; status: string }>(
    "/api/hr/leave-requests",
    {
      method: "POST",
      body: JSON.stringify({
        ...input,
        idempotencyKey: `web-leave-${crypto.randomUUID()}`,
      }),
    },
    1,
    "employee",
  );
}
export async function reviewBackendHrLeaveRequest(
  id: string,
  status: "approved" | "rejected",
  reason?: string,
) {
  return requestWithRetry<{ ok: boolean; status: string }>(
    `/api/hr/leave-requests/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ status, reason: reason?.trim() || undefined }),
    },
    1,
    "admin",
  );
}
export async function manageBackendHrLeaveApproval(
  id: string,
  input: {
    action: "delegate" | "escalate" | "return_for_edit" | "cancel_delegation";
    reason: string;
    toApproverId?: string;
    startsAt?: string;
    endsAt?: string;
    toRole?: "owner";
  },
) {
  return requestWithRetry<{ ok: boolean; status: string }>(
    `/api/hr/leave-requests/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        action: input.action,
        reason: input.reason.trim(),
        toApproverId: input.toApproverId,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        toRole: input.toRole,
      }),
    },
    1,
    "admin",
  );
}

export type HrLeaveLifecycleAction =
  "edit" | "split" | "cancel" | "extend" | "early_return";
export async function updateBackendHrLeaveLifecycle(input: {
  id: string;
  action: HrLeaveLifecycleAction;
  idempotencyKey: string;
  newEndAt?: string;
  actualReturnAt?: string;
  leaveTypeId?: string;
  startAt?: string;
  endAt?: string;
  splitAt?: string;
  additionalMinutes?: number;
  reason?: string;
}) {
  return requestWithRetry<{
    ok: boolean;
    id: string;
    status: string;
    restoredMinutes?: number;
    additionalMinutes?: number;
  }>(
    `/api/hr/leave-requests/${encodeURIComponent(input.id)}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        action: input.action,
        idempotencyKey: input.idempotencyKey,
        newEndAt: input.newEndAt,
        actualReturnAt: input.actualReturnAt,
        leaveTypeId: input.leaveTypeId,
        startAt: input.startAt,
        endAt: input.endAt,
        splitAt: input.splitAt,
        additionalMinutes: input.additionalMinutes,
        reason: input.reason?.trim() || undefined,
      }),
    },
    1,
    "employee",
  );
}
export async function getBackendAudit(limit = 500) {
  return request<any[]>(
    `/api/audit?limit=${Math.min(limit, 2000)}`,
    {},
    "admin",
  );
}
export async function getBackendSettings() {
  const [settings, locations] = await Promise.all([
    request<Settings>("/api/settings", {}, "admin"),
    getBackendLocations("admin"),
  ]);
  return normalizeMainLocationSettings({ ...settings, locations });
}
export async function renameBackendSpecialty(oldName: string, newName: string) {
  return requestWithRetry<{ ok: boolean; updatedEmployees: number }>(
    "/api/settings/specialties/rename",
    {
      method: "POST",
      body: JSON.stringify({ oldName, newName }),
    },
    3,
    "admin",
  );
}
export async function deleteBackendSpecialty(name: string) {
  return requestWithRetry<{ ok: boolean; updatedEmployees: number }>(
    "/api/settings/specialties/delete",
    {
      method: "POST",
      body: JSON.stringify({ name }),
    },
    3,
    "admin",
  );
}
export async function getBackendSystemTimeZone() {
  return request<{ timezone: string }>("/api/system/timezone");
}
export async function saveBackendTimeZoneChange(input: {
  timezone: string;
  reason: string;
  effectiveFrom?: string;
}) {
  return request<{
    change: {
      id: string;
      timezone: string;
      effectiveFrom: string;
      effectiveTo: string | null;
      reason: string;
      changedBy: string;
      createdAt: string;
    };
  }>(
    "/api/enterprise/timezones",
    {
      method: "POST",
      body: JSON.stringify({
        ...input,
        effectiveFrom: input.effectiveFrom || new Date().toISOString(),
      }),
    },
    "admin",
  );
}
export async function saveBackendSettings(
  settings: Partial<Settings> & { ownerPassword?: string },
) {
  // Timezone changes have a dedicated effective-dated API. Never let a
  // general settings save bypass the historical timezone ledger.
  const generalSettings: Partial<Settings> & { ownerPassword?: string } = {
    ...settings,
  };
  delete generalSettings.timezone;
  return requestWithRetry<{ ok: boolean }>(
    "/api/settings",
    { method: "PUT", body: JSON.stringify(generalSettings) },
    3,
    "admin",
  );
}
export type HolidayCountryOption = {
  code: string;
  name: string;
  nameEn: string;
};
export type HolidayCalendarEntry = {
  countryCode: string;
  date: string;
  name: string;
  type: string;
  year: number;
  sourceVersion: string;
  updatedAt: string;
};
export async function getHolidayCountries() {
  return request<{ sourceVersion: string; countries: HolidayCountryOption[] }>(
    "/api/holiday-countries",
    {},
    "admin",
  );
}
export async function getHolidayCalendar(country: string, year: number) {
  return request<{
    country: string;
    year: number;
    holidays: HolidayCalendarEntry[];
  }>(
    `/api/holiday-calendar?country=${encodeURIComponent(country)}&year=${year}`,
    {},
    "admin",
  );
}
export async function refreshHolidayCalendar(country: string, year: number) {
  return requestWithRetry<{
    countryCode: string;
    year: number;
    count: number;
    sourceVersion: string;
    updatedAt: string;
  }>(
    "/api/holiday-calendar/refresh",
    { method: "POST", body: JSON.stringify({ country, year }) },
    3,
    "admin",
  );
}
export async function getBackendLocations(role?: RoleHint) {
  return request<Location[]>("/api/locations", {}, role || activeRole());
}
export async function saveBackendLocation(location: Location) {
  return requestWithRetry<{ ok: boolean }>(
    "/api/locations",
    { method: "PUT", body: JSON.stringify(location) },
    3,
    "admin",
  );
}
export async function deleteBackendLocation(id: string) {
  return requestWithRetry<{ ok: boolean }>(
    `/api/locations/${encodeURIComponent(id)}`,
    { method: "DELETE" },
    3,
    "admin",
  );
}
export async function getBackendEmployeeLocation(): Promise<{
  location: Location;
}> {
  const employee = await getBackendEmployeeProfile();
  const locations = await getBackendLocations("employee");
  const candidate = resolveEmployeeAttendanceLocation(
    employee.locationId,
    locations,
  );
  if (!candidate) throw new Error("لا يوجد موقع عمل محفوظ في قاعدة بيانات D1.");
  const lat = Number(candidate.lat);
  const lng = Number(candidate.lng);
  const radiusMeters = Number(candidate.radiusMeters);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    !Number.isFinite(radiusMeters) ||
    radiusMeters <= 0
  )
    throw new Error("بيانات موقع العمل في قاعدة بيانات D1 غير صالحة.");
  return {
    location: {
      id: String(candidate.id),
      name: String(candidate.name || "المقر الرئيسي"),
      lat,
      lng,
      radiusMeters,
    },
  };
}
const requestEmployeeProfile = createSingleFlightRequest<Employee>();
export async function getBackendEmployeeProfile() {
  const currentToken = tokenForRole("employee");
  if (!currentToken)
    throw new Error("جلسة الموظف غير موجودة. يرجى تسجيل الدخول مرة أخرى.");

  return requestEmployeeProfile(currentToken, () =>
    requestWithRetry<Employee>(
      "/api/employee/profile",
      {},
      5,
      "employee",
    ),
  );
}

export interface EmployeeAttendancePolicy {
  allowEarlyCheckIn: boolean;
  earlyCheckInGraceMinutes: number;
}

export async function getBackendEmployeeAttendancePolicy() {
  return request<EmployeeAttendancePolicy>(
    "/api/employee/attendance-policy",
    {},
    "employee",
  );
}
type EmployeeDirectoryPage = {
  employees: Employee[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
};

const EMPLOYEE_DIRECTORY_PAGE_SIZE = 20;
const EMPLOYEE_DIRECTORY_PAGE_CONCURRENCY = 2;

type WorkforceControl = {
  id: string;
  isVip?: boolean;
  autoCheckIn?: boolean;
  autoCheckOut?: boolean;
};

type WorkforceControlsPage = {
  employees: WorkforceControl[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
};

async function fetchAllBackendWorkforceControls(): Promise<WorkforceControl[]> {
  const pageSize = EMPLOYEE_DIRECTORY_PAGE_SIZE;
  const first = await requestWithRetry<
    WorkforceControlsPage | WorkforceControl[]
  >(
    `/api/manager/workforce-controls?page=1&pageSize=${pageSize}`,
    {},
    3,
    "admin",
  );

  // Older Worker versions ignore pagination and retain the original array
  // response. Keep this compatibility path while bounding requests to newer
  // deployments that return page metadata.
  if (Array.isArray(first)) return first;

  const pagination = first.pagination;
  if (
    !Array.isArray(first.employees) ||
    pagination?.page !== 1 ||
    pagination.pageSize !== pageSize ||
    !Number.isSafeInteger(pagination.total) ||
    pagination.total < 0 ||
    !Number.isSafeInteger(pagination.totalPages) ||
    pagination.totalPages < 0
  ) {
    throw new Error("استجابة صفحات إعدادات الموظفين غير صالحة.");
  }

  const controls = [...first.employees];
  const seenIds = new Set(controls.map((control) => String(control.id)));

  for (
    let firstPage = 2;
    firstPage <= pagination.totalPages;
    firstPage += EMPLOYEE_DIRECTORY_PAGE_CONCURRENCY
  ) {
    const pageNumbers = Array.from(
      {
        length: Math.min(
          EMPLOYEE_DIRECTORY_PAGE_CONCURRENCY,
          pagination.totalPages - firstPage + 1,
        ),
      },
      (_, index) => firstPage + index,
    );
    const pages = await Promise.all(
      pageNumbers.map((page) =>
        requestWithRetry<WorkforceControlsPage>(
          `/api/manager/workforce-controls?page=${page}&pageSize=${pageSize}`,
          {},
          3,
          "admin",
        ),
      ),
    );

    for (let index = 0; index < pages.length; index += 1) {
      const result = pages[index];
      if (
        !Array.isArray(result.employees) ||
        result.pagination?.page !== pageNumbers[index] ||
        result.pagination?.pageSize !== pageSize ||
        result.pagination?.total !== pagination.total ||
        result.pagination?.totalPages !== pagination.totalPages
      ) {
        throw new Error(
          "تغيرت إعدادات الموظفين أثناء تحميل الصفحات. أعد المحاولة.",
        );
      }

      for (const control of result.employees) {
        const id = String(control.id);
        if (seenIds.has(id)) {
          throw new Error("تكررت إعدادات موظف أثناء التحميل. أعد المحاولة.");
        }
        seenIds.add(id);
        controls.push(control);
      }
    }
  }

  if (controls.length !== pagination.total) {
    throw new Error("لم يكتمل تحميل إعدادات جميع الموظفين. أعد المحاولة.");
  }

  return controls;
}

async function fetchAllBackendEmployees(): Promise<Employee[]> {
  const first = await requestWithRetry<
    EmployeeDirectoryPage | Employee[]
  >(
    `/api/employees?page=1&pageSize=${EMPLOYEE_DIRECTORY_PAGE_SIZE}`,
    {},
    3,
    "admin",
  );

  // Older Worker deployments ignore pagination parameters and return the
  // original array contract. Preserve their employee-control enrichment
  // until the API and frontend have both been deployed.
  if (Array.isArray(first)) {
    const controls = await fetchAllBackendWorkforceControls().catch(
      () => [],
    );
    const byId = new Map(
      controls.map((control) => [String(control.id), control]),
    );

    return first.map((employee) => {
      const control = byId.get(String(employee.id));
      return {
        ...employee,
        ...(control
          ? {
              isVip: Boolean(control.isVip),
              autoCheckIn: Boolean(control.autoCheckIn),
              autoCheckOut: Boolean(control.autoCheckOut),
            }
          : {}),
      };
    });
  }

  const pagination = first.pagination;
  if (
    !Array.isArray(first.employees) ||
    !pagination ||
    pagination.page !== 1 ||
    pagination.pageSize !== EMPLOYEE_DIRECTORY_PAGE_SIZE ||
    !Number.isSafeInteger(pagination.total) ||
    pagination.total < 0 ||
    !Number.isSafeInteger(pagination.totalPages) ||
    pagination.totalPages < 0
  ) {
    throw new Error("استجابة صفحات دليل الموظفين غير صالحة.");
  }

  const employees = [...first.employees];
  const seenIds = new Set(employees.map((employee) => String(employee.id)));

  for (
    let firstPage = 2;
    firstPage <= pagination.totalPages;
    firstPage += EMPLOYEE_DIRECTORY_PAGE_CONCURRENCY
  ) {
    const pageNumbers = Array.from(
      {
        length: Math.min(
          EMPLOYEE_DIRECTORY_PAGE_CONCURRENCY,
          pagination.totalPages - firstPage + 1,
        ),
      },
      (_, index) => firstPage + index,
    );
    const pages = await Promise.all(
      pageNumbers.map((page) =>
        requestWithRetry<EmployeeDirectoryPage>(
          `/api/employees?page=${page}&pageSize=${EMPLOYEE_DIRECTORY_PAGE_SIZE}`,
          {},
          3,
          "admin",
        ),
      ),
    );

    for (let index = 0; index < pages.length; index += 1) {
      const result = pages[index];
      if (
        !Array.isArray(result.employees) ||
        result.pagination?.page !== pageNumbers[index] ||
        result.pagination?.pageSize !== EMPLOYEE_DIRECTORY_PAGE_SIZE ||
        result.pagination?.total !== pagination.total ||
        result.pagination?.totalPages !== pagination.totalPages
      ) {
        throw new Error(
          "تغيرت بيانات دليل الموظفين أثناء التحميل. أعد المحاولة.",
        );
      }

      for (const employee of result.employees) {
        const id = String(employee.id);
        if (seenIds.has(id)) {
          throw new Error(
            "تكررت سجلات أثناء تحميل دليل الموظفين. أعد المحاولة.",
          );
        }
        seenIds.add(id);
        employees.push(employee);
      }
    }
  }

  if (employees.length !== pagination.total) {
    throw new Error(
      "لم يكتمل تحميل جميع صفحات دليل الموظفين. أعد المحاولة.",
    );
  }

  return employees;
}

export async function getBackendEmployees() {
  const employees = await fetchAllBackendEmployees();
  return employees.map((employee) => ({
    ...employee,
    avatar: employeeAvatarUrl(employee.avatar, employee.id),
  }));
}
export async function createBackendEmployee(input: Record<string, unknown>) {
  const avatar = await prepareAvatar(input.avatar);
  const { avatar: _avatar, ...payload } = input;
  const created = await requestWithRetry<{ ok: boolean; employee: Employee }>(
    "/api/employees",
    { method: "POST", body: JSON.stringify(payload) },
    3,
    "admin",
  );
  if (avatar && created.employee?.id) {
    const uploaded = await uploadEmployeeAvatar(created.employee.id, avatar);
    created.employee = {
      ...created.employee,
      avatar: employeeAvatarUrl(uploaded.key, created.employee.id),
    };
  }
  return created;
}
export async function updateBackendEmployee(
  id: string,
  input: Record<string, unknown>,
) {
  const hasAvatar = Object.prototype.hasOwnProperty.call(input, "avatar");
  const avatar = hasAvatar ? await prepareAvatar(input.avatar) : undefined;
  const { avatar: _avatar, ...payload } = input;
  const updated = await requestWithRetry<{ ok: boolean; employee: Employee }>(
    `/api/employees/${encodeURIComponent(id)}`,
    { method: "PATCH", body: JSON.stringify(payload) },
    3,
    "admin",
  );
  if (hasAvatar) {
    if (avatar) {
      const uploaded = await uploadEmployeeAvatar(id, avatar);
      updated.employee = {
        ...updated.employee,
        avatar: employeeAvatarUrl(uploaded.key, id),
      };
    } else {
      await deleteEmployeeAvatar(id);
      updated.employee = { ...updated.employee, avatar: null };
    }
  }
  return updated;
}
export async function deleteBackendEmployee(id: string) {
  return requestWithRetry<{ ok: boolean }>(
    `/api/employees/${encodeURIComponent(id)}`,
    { method: "DELETE" },
    3,
    "admin",
  );
}
export async function getBackendEscapeEvents(employeeId?: string, limit = 500) {
  const query = new URLSearchParams({ limit: String(Math.min(limit, 2000)) });
  if (employeeId) query.set("employeeId", employeeId);
  return request<EscapeEvent[]>(
    `/api/escape-events?${query.toString()}`,
    {},
    "admin",
  );
}
export async function createBackendEscapeEvent(input: {
  employeeId: string;
  status: "escaped" | "returned";
  reason?: string;
  lat?: number;
  lng?: number;
}) {
  return requestWithRetry<{ ok: boolean; event: EscapeEvent }>(
    "/api/escape-events",
    { method: "POST", body: JSON.stringify(input) },
    3,
    "admin",
  );
}
export type BackendDiagnosticIncident = {
  code: string;
  level: "error" | "warning" | "info";
  phase: string;
  operation: string;
  route: string;
  requestId: string | null;
  firstSeen: string;
  lastSeen: string;
  count: number;
  status: string;
};

export async function getBackendDiagnosticIncidents(): Promise<BackendDiagnosticIncident[]> {
  return request<BackendDiagnosticIncident[]>("/api/diagnostics/events", {}, "admin");
}

export async function backendHealth() {
  return request<{
    ok: boolean;
    database?: string;
    ownerInitialized?: boolean;
  }>("/api/health");
}
export type { AdminAccount };
export type BackendResetMode = "operational" | "full";

const pendingResetIdempotencyKeys = new Map<BackendResetMode, string>();
const RESET_IDEMPOTENCY_STORAGE_KEY = "hadir.pending_reset_idempotency";

function readPendingResetIdempotencyKey(mode: BackendResetMode): string | null {
  try {
    return (
      sessionStorage.getItem(`${RESET_IDEMPOTENCY_STORAGE_KEY}.${mode}`) ||
      pendingResetIdempotencyKeys.get(mode) ||
      null
    );
  } catch {
    return pendingResetIdempotencyKeys.get(mode) || null;
  }
}

function writePendingResetIdempotencyKey(
  mode: BackendResetMode,
  value: string | null,
): void {
  if (value) pendingResetIdempotencyKeys.set(mode, value);
  else pendingResetIdempotencyKeys.delete(mode);
  try {
    const key = `${RESET_IDEMPOTENCY_STORAGE_KEY}.${mode}`;
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    // In-memory idempotency remains available when session storage is blocked.
  }
}

export async function resetBackendTestData(
  mode: BackendResetMode,
  confirmation: string,
) {
  const idempotencyKey =
    readPendingResetIdempotencyKey(mode) || `reset-${crypto.randomUUID()}`;
  writePendingResetIdempotencyKey(mode, idempotencyKey);
  try {
    const result = await requestWithRetry<{
      ok: boolean;
      mode: BackendResetMode;
      deleted: Record<string, number>;
      r2Deleted: Record<string, number>;
      preserved: string[];
      warnings: string[];
      message: string;
      error?: string;
      code?: string;
      requestId?: string;
      phase?: string;
      outcome?: "success" | "failed" | "partial";
    }>(
      "/api/workforce/reset",
      {
        method: "POST",
        body: JSON.stringify({ mode, confirmation }),
        headers: { "x-idempotency-key": idempotencyKey },
      },
      1,
      "admin",
    );
    writePendingResetIdempotencyKey(mode, null);
    return result;
  } catch (error) {
    if (!isTransientNetworkError(error))
      writePendingResetIdempotencyKey(mode, null);
    throw error;
  }
}
