import { getBackendApiUrl } from "./apiUrl";
export type DiagnosticLevel = "error" | "warning" | "info";
export type DiagnosticEntry = {
  schemaVersion: 1;
  service: "frontend";
  phase: string;
  actorRole?: "owner" | "manager" | "employee" | "unknown";
  durationMs?: number;
  outcome: "success" | "failed" | "partial" | "rolled_back";
  errorName?: string;
  id: string;
  timestamp: string;
  level: DiagnosticLevel;
  code: string;
  message: string;
  errorMessage?: string;
  name?: string;
  route?: string;
  page?: string;
  operation?: string;
  requestId?: string;
  count?: number;
  firstSeen?: string;
  lastSeen?: string;
  lastRequestId?: string;
  context?: Record<string, unknown>;
};

type DiagnosticContext = Record<string, unknown>;
type NormalizedError = { name?: string; message: string };
const KEY = "hadir_diagnostics_v1";
const MAX_ENTRIES = 300;
const MAX_TEXT = 4000;
const DEDUPE_WINDOW_MS = 60_000;
const SENSITIVE_KEY = /(authorization|bearer|cookie|password|passwd|token|secret|api[-_]?key|session|credential|private[-_]?key|email|phone|mobile|employee(name|id|number)|job(number)?|address|latitude|longitude|gps|qr(code)?|fingerprint|ip(address)?)/i;
const SENSITIVE_VALUE = /(?:bearer\s+|token\s*[=:]\s*|password\s*[=:]\s*|passwd\s*[=:]\s*|secret\s*[=:]\s*|api[-_]?key\s*[=:]\s*|cookie\s*:\s*|x-api-key\s*:\s*|client_secret\s*[=:]\s*|private_key\s*[=:]\s*)[^\s,;]+/gi;
const EMAIL_VALUE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const IPV4_VALUE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const PHONE_VALUE = /(?<![A-Za-z0-9])(?:\+?[0-9٠-٩۰-۹][0-9٠-٩۰-۹ ().-]{7,}[0-9٠-٩۰-۹])(?![A-Za-z0-9])/g;
const SAFE_CONTEXT_KEYS = new Set([
  "phase", "operation", "route", "page", "requestId", "durationMs",
  "actorRole", "service", "status", "httpStatus", "retryCount",
  "online", "visibilityState", "workerVersion", "source", "line", "column",
]);
let installed = false;

function clip(value: string): string {
  return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value;
}

function safeText(value: string): string {
  return clip(value
    .replace(SENSITIVE_VALUE, "[REDACTED]")
    .replace(EMAIL_VALUE, "[REDACTED_EMAIL]")
    .replace(IPV4_VALUE, "[REDACTED_IP]")
    .replace(PHONE_VALUE, "[REDACTED_PHONE]"));
}

function safeRoute(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const raw = value.trim();
  try {
    const parsed = new URL(raw, typeof window !== "undefined" ? window.location.origin : "https://hadir.invalid");
    return clip(parsed.pathname.replace(/\/{2,}/g, "/").slice(0, 300));
  } catch {
    return clip(raw.split(/[?#]/, 1)[0].replace(/[^\p{L}\p{N}/._-]/gu, "").slice(0, 300));
  }
}

function sanitizeContext(context?: DiagnosticContext): DiagnosticContext | undefined {
  if (!context) return undefined;
  const sanitized = redact(context) as DiagnosticContext;
  const output: DiagnosticContext = {};
  for (const [key, value] of Object.entries(sanitized)) {
    if (!SAFE_CONTEXT_KEYS.has(key) || key === "stack" || key === "componentStack") continue;
    if (key === "route" || key === "source") {
      const route = safeRoute(value);
      if (route) output[key] = route;
      continue;
    }
    if (key === "durationMs" || key === "line" || key === "column" || key === "httpStatus" || key === "retryCount") {
      if (typeof value === "number" && Number.isFinite(value)) output[key] = Math.max(0, Math.min(value, 86400000));
      continue;
    }
    if (typeof value === "string") output[key] = safeText(value).slice(0, 300);
    else if (typeof value === "boolean") output[key] = value;
  }
  return output;
}

function redact(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value == null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return clip(value.replace(SENSITIVE_VALUE, "[REDACTED]"));
  if (typeof value === "bigint") return String(value);
  if (typeof value === "function") return "[function]";
  if (typeof value !== "object") return String(value);
  if (seen.has(value)) return "[circular]";
  seen.add(value);
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redact(item, seen));
  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 50))
    output[key] = SENSITIVE_KEY.test(key) ? "[REDACTED]" : redact(item, seen);
  return output;
}

function normalizeError(error: unknown): NormalizedError {
  if (error instanceof Error) return { name: error.name, message: safeText(error.message || error.name || "Unknown error") };
  if (typeof error === "string") return { message: safeText(error) };
  if (error == null) return { message: "Unknown error" };
  try {
    const serialized = JSON.stringify(redact(error));
    return { message: clip(serialized === undefined ? String(error) : serialized) };
  } catch {
    return { message: "Unserializable thrown value" };
  }
}

function read(): DiagnosticEntry[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    // Drop legacy stack traces and component paths from previously persisted diagnostics.
    const safeEntries = parsed
      .slice(0, MAX_ENTRIES)
      .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object" && !Array.isArray(entry))
      .map((entry) => {
        const sanitized = redact(entry) as Record<string, unknown>;
        delete sanitized.stack;
        delete sanitized.componentStack;
        sanitized.message = safeText(String(sanitized.message || "Diagnostic event"));
        if (typeof sanitized.errorMessage === "string")
          sanitized.errorMessage = safeText(sanitized.errorMessage);
        if (typeof sanitized.name === "string")
          sanitized.name = safeText(sanitized.name).slice(0, 120);
        if (typeof sanitized.errorName === "string")
          sanitized.errorName = safeText(sanitized.errorName).slice(0, 120);
        if (typeof sanitized.code !== "string" || !/^[A-Z0-9_.:-]{1,80}$/i.test(sanitized.code))
          sanitized.code = "UNKNOWN_ERROR";
        sanitized.route = safeRoute(sanitized.route);
        sanitized.context = sanitizeContext(
          sanitized.context && typeof sanitized.context === "object"
            ? sanitized.context as DiagnosticContext
            : undefined,
        );
        return sanitized as unknown as DiagnosticEntry;
      });
    // Rewrite old records immediately so stack traces are not left at rest.
    if (JSON.stringify(safeEntries) !== JSON.stringify(parsed)) {
      try {
        localStorage.setItem(KEY, JSON.stringify(safeEntries));
      } catch {
        // Sanitized records remain available in memory when storage is blocked.
      }
    }
    return safeEntries;
  } catch {
    return [];
  }
}

function createId(): string {
  try { return crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`; }
  catch { return String(Date.now()); }
}


const REPORTABLE_CODES = new Set([
  "API_NETWORK_UNAVAILABLE", "API_SERVER_ERROR", "API_SLOW_RESPONSE", "API_REQUEST_TIMEOUT",
  "WORKER_UNHANDLED_ERROR", "D1_OPERATION_FAILED", "R2_OPERATION_FAILED",
  "APP_RENDER_ERROR", "JS_RUNTIME_ERROR", "UNHANDLED_PROMISE",
]);
const reportCooldown = new Map<string, number>();
function reportDiagnosticSafely(entry: DiagnosticEntry): void {
  try {
  if (entry.level !== "error" || !REPORTABLE_CODES.has(entry.code) || typeof window === "undefined") return;
  const apiUrl = getBackendApiUrl();
  if (!apiUrl) return;
  const adminToken = localStorage.getItem("hadir.api.token.admin") || "";
  const employeeToken = localStorage.getItem("hadir.api.token.employee") || "";
  const authToken = adminToken || employeeToken;
  if (!authToken) return;
  const key = [entry.code, entry.phase, entry.operation || "", entry.route || ""].join("|");
  const now = Date.now();
  const previous = reportCooldown.get(key) || 0;
  if (now - previous < DEDUPE_WINDOW_MS) return;
  reportCooldown.set(key, now);
  if (reportCooldown.size > 200) {
    for (const [storedKey, timestamp] of reportCooldown) {
      if (now - timestamp > DEDUPE_WINDOW_MS) reportCooldown.delete(storedKey);
    }
  }
  const payload = {
    code: entry.code,
    phase: entry.phase,
    operation: entry.operation || "unknown",
    route: entry.route || window.location.pathname,
    requestId: entry.requestId,
    durationMs: entry.durationMs,
  };
  const endpoint = `${apiUrl.replace(/\/$/, "")}/api/diagnostics/events`;
  void (async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${authToken}` },
          credentials: "include",
          cache: "no-store",
          body: JSON.stringify(payload),
          keepalive: true,
        });
        if (response.ok || (response.status >= 400 && response.status < 500 && response.status !== 429)) return;
      } catch {
        // A failed reporting request must not recurse into diagnostics.
      }
      if (attempt < 2) {
        await new Promise((resolve) => window.setTimeout(resolve, 750 * 2 ** attempt));
      }
    }
  })().catch(() => undefined);
  } catch {
    // Diagnostics must remain non-blocking even when browser storage or fetch is unavailable.
  }
}

export function recordDiagnostic(
  level: DiagnosticLevel,
  code: string,
  message: string,
  error?: unknown,
  context?: DiagnosticContext,
): DiagnosticEntry {
  const normalized = normalizeError(error);
  const safeContext = sanitizeContext(context);
  const entry: DiagnosticEntry = {
    schemaVersion: 1,
    service: "frontend",
    phase: typeof safeContext?.phase === "string" ? safeContext.phase : typeof safeContext?.operation === "string" ? safeContext.operation : "ui",
    actorRole: ["owner", "manager", "employee", "unknown"].includes(String(safeContext?.actorRole)) ? safeContext?.actorRole as DiagnosticEntry["actorRole"] : undefined,
    durationMs: typeof safeContext?.durationMs === "number" ? safeContext.durationMs : undefined,
    outcome: level === "error" ? "failed" : level === "warning" ? "partial" : "success",
    errorName: normalized.name,
    id: createId(), timestamp: new Date().toISOString(), level,
    code: /^[A-Z0-9_.:-]{1,80}$/i.test(String(code || "")) ? String(code) : "UNKNOWN_ERROR",
    message: safeText(String(message || normalized.message)),
    errorMessage: normalized.message,
    name: normalized.name,
    route: safeRoute(safeContext?.route),
    page: typeof safeContext?.page === "string" ? safeContext.page : undefined,
    operation: typeof safeContext?.operation === "string" ? safeContext.operation : undefined,
    requestId: typeof safeContext?.requestId === "string" ? safeContext.requestId : normalized.message.match(/\breq_[a-zA-Z0-9_-]{8,64}\b/)?.[0],
    context: safeContext,
  };
  try {
    if (typeof localStorage !== "undefined") {
      const existing = read();
      const duplicateIndex = existing.findIndex((item) =>
        item.code === entry.code &&
        item.message === entry.message &&
        item.operation === entry.operation &&
        Date.now() - new Date(item.lastSeen || item.timestamp).getTime() <= DEDUPE_WINDOW_MS
      );
      if (duplicateIndex >= 0) {
        const previous = existing[duplicateIndex];
        const aggregated: DiagnosticEntry = {
          ...previous,
          count: (previous.count || 1) + 1,
          firstSeen: previous.firstSeen || previous.timestamp,
          lastSeen: entry.timestamp,
          lastRequestId: entry.requestId || previous.lastRequestId,
        };
        existing.splice(duplicateIndex, 1);
        localStorage.setItem(KEY, JSON.stringify([aggregated, ...existing].slice(0, MAX_ENTRIES)));
        reportDiagnosticSafely(aggregated);
        return aggregated;
      }
      entry.count = 1;
      entry.firstSeen = entry.timestamp;
      entry.lastSeen = entry.timestamp;
      entry.lastRequestId = entry.requestId;
      localStorage.setItem(KEY, JSON.stringify([entry, ...existing].slice(0, MAX_ENTRIES)));
    }
  } catch {
    // Diagnostics must never become a second application failure.
  }
  reportDiagnosticSafely(entry);
  return entry;
}

export function getDiagnostics(): DiagnosticEntry[] { return read(); }
export function clearDiagnostics(): void {
  try { localStorage.removeItem(KEY); } catch { /* Storage may be unavailable. */ }
}

export function installGlobalDiagnostics(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event) => recordDiagnostic("error", "JS_RUNTIME_ERROR", event.message || "حدث خطأ في JavaScript.", event.error, {
    source: event.filename, line: event.lineno, column: event.colno,
    route: window.location.pathname, page: document.title, operation: "window.error",
  }));
  window.addEventListener("unhandledrejection", (event) => recordDiagnostic("error", "UNHANDLED_PROMISE", "حدث خطأ غير معالج في Promise.", event.reason, {
    route: window.location.pathname, page: document.title, operation: "window.unhandledrejection",
  }));
}
