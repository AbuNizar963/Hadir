export type DiagnosticLevel = "info" | "warning" | "error";
export type DiagnosticOutcome = "success" | "failed" | "partial" | "rolled_back";

export const DIAGNOSTIC_CODES = {
  RESET_STARTED: { level: "info" as const, action: "none" },
  RESET_COMPLETED: { level: "info" as const, action: "none" },
  RESET_PHASE_COMPLETED: { level: "info" as const, action: "none" },
  RESET_PHASE_FAILED: { level: "error" as const, action: "manual_review" },
  RESET_ALREADY_RUNNING: { level: "warning" as const, action: "retry" },
  RESET_IDEMPOTENCY_KEY_INVALID: { level: "warning" as const, action: "retry" },
  RESET_IDEMPOTENCY_KEY_CONFLICT: { level: "warning" as const, action: "manual_review" },
  RESET_COORDINATOR_UNAVAILABLE: { level: "error" as const, action: "manual_review" },
  RESET_IDEMPOTENCY_FINALIZE_FAILED: { level: "error" as const, action: "manual_review" },
  RESET_OWNER_INACTIVE: { level: "error" as const, action: "reauthenticate" },
  RESET_SCHEMA_READ_FAILED: { level: "error" as const, action: "manual_review" },
  RESET_DATABASE_CHECK_FAILED: { level: "error" as const, action: "manual_review" },
  RESET_D1_BATCH_FAILED: { level: "error" as const, action: "manual_review" },
  RESET_R2_PREFLIGHT_FAILED: { level: "error" as const, action: "manual_review" },
  RESET_R2_DELETE_FAILED: { level: "error" as const, action: "manual_review" },
  RESET_OPERATION_FAILED: { level: "error" as const, action: "manual_review" },
  AUTH_SESSION_EXPIRED: { level: "warning" as const, action: "reauthenticate" },
  AUTH_FORBIDDEN: { level: "warning" as const, action: "manual_review" },
  NETWORK_UNAVAILABLE: { level: "warning" as const, action: "retry" },
  API_SLOW_RESPONSE: { level: "warning" as const, action: "retry" },
  API_REQUEST_TIMEOUT: { level: "warning" as const, action: "retry" },
  API_NETWORK_UNAVAILABLE: { level: "error" as const, action: "retry" },
  API_SERVER_ERROR: { level: "error" as const, action: "manual_review" },
  API_AUTH_REQUIRED: { level: "warning" as const, action: "reauthenticate" },
  API_FORBIDDEN: { level: "warning" as const, action: "manual_review" },
  API_CONCURRENCY_CONFLICT: { level: "warning" as const, action: "retry" },
  WORKER_UNHANDLED_ERROR: { level: "error" as const, action: "manual_review" },
  D1_OPERATION_FAILED: { level: "error" as const, action: "manual_review" },
  R2_OPERATION_FAILED: { level: "error" as const, action: "manual_review" },
  APP_RENDER_ERROR: { level: "error" as const, action: "manual_review" },
  JS_RUNTIME_ERROR: { level: "error" as const, action: "manual_review" },
  UNHANDLED_PROMISE: { level: "error" as const, action: "manual_review" },
} as const;

export type DiagnosticCode = keyof typeof DIAGNOSTIC_CODES;

const REQUEST_ID_PATTERN = /^req_[a-zA-Z0-9_-]{8,64}$/;

export function normalizeRequestId(value: string | null | undefined): string {
  const candidate = value?.trim() || "";
  if (REQUEST_ID_PATTERN.test(candidate)) return candidate;
  return `req_${crypto.randomUUID().replace(/-/g, "")}`;
}

const SECRET_KEY = /(authorization|cookie|password|passwd|token|secret|api[-_]?key|client[-_]?secret|private[-_]?key|credential|session|email|phone|mobile|employee(name|id|number)|job(number)?|address|latitude|longitude|gps|qr(code)?|fingerprint|ip(address)?)/i;
const SECRET_VALUE = /(?:bearer\s+|token\s*[=:]\s*|password\s*[=:]\s*|passwd\s*[=:]\s*|secret\s*[=:]\s*|api[-_]?key\s*[=:]\s*|cookie\s*:\s*|x-api-key\s*:\s*|client_secret\s*[=:]\s*|private_key\s*[=:]\s*)[^\s,;]+/gi;
const EMAIL_VALUE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const IPV4_VALUE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const PHONE_VALUE = /(?<![A-Za-z0-9])(?:\+?[0-9٠-٩۰-۹][0-9٠-٩۰-۹ ().-]{7,}[0-9٠-٩۰-۹])(?![A-Za-z0-9])/g;

function sanitizeDiagnosticText(value: string): string {
  return value.slice(0, 4000)
    .replace(SECRET_VALUE, "[REDACTED]")
    .replace(EMAIL_VALUE, "[REDACTED_EMAIL]")
    .replace(IPV4_VALUE, "[REDACTED_IP]")
    .replace(PHONE_VALUE, "[REDACTED_PHONE]");
}

export function redactDiagnosticValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return sanitizeDiagnosticText(value);
  if (typeof value === "bigint") return String(value);
  if (typeof value !== "object") return String(value);
  if (seen.has(value)) return "[circular]";
  seen.add(value);
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => redactDiagnosticValue(item, seen));
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 50)) {
    result[key] = SECRET_KEY.test(key) ? "[REDACTED]" : redactDiagnosticValue(item, seen);
  }
  return result;
}

export function resetErrorCode(error: unknown): DiagnosticCode {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (message.includes("RESET_OWNER_ACCOUNT_NOT_FOUND_OR_INACTIVE")) return "RESET_OWNER_INACTIVE";
  if (message.includes("RESET_FOREIGN_KEY_SCHEMA_READ_FAILED") || message.includes("RESET_SCHEMA_READ_FAILED")) return "RESET_SCHEMA_READ_FAILED";
  if (message.includes("RESET_DATABASE_") || message.includes("RESET_FOREIGN_KEY_CHECK_FAILED")) return "RESET_DATABASE_CHECK_FAILED";
  if (message.includes("RESET_D1_BATCH_FAILED")) return "RESET_D1_BATCH_FAILED";
  if (message.includes("RESET_R2_PREFLIGHT_FAILED") || message.includes("RESET_R2_BUCKET_BINDING_MISSING")) return "RESET_R2_PREFLIGHT_FAILED";
  if (message.includes("R2")) return "RESET_R2_DELETE_FAILED";
  return "RESET_OPERATION_FAILED";
}


export function safeErrorSummary(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const known = [
    "RAW_EVENT_NOT_FOUND",
    "SQLITE_AUTH",
    "SQLITE_BUSY",
    "SQLITE_CONSTRAINT",
    "SQLITE_ERROR",
    "D1_ERROR",
    "R2_ACCESS_DENIED",
    "TIMEOUT",
  ];
  return known.find((marker) => message.toUpperCase().includes(marker)) || "PROVIDER_OPERATION_FAILED";
}

export type DiagnosticEvent = {
  schemaVersion: 1;
  timestamp: string;
  level: DiagnosticLevel;
  code: string;
  service: "worker" | "d1" | "r2";
  phase: string;
  operation: string;
  requestId: string;
  actorRole: string;
  durationMs?: number;
  outcome: DiagnosticOutcome;
  errorName?: string;
  errorMessage?: string;
};

export function createDiagnosticEvent(input: Omit<DiagnosticEvent, "schemaVersion" | "timestamp">): DiagnosticEvent {
  const safe = redactDiagnosticValue(input) as Omit<DiagnosticEvent, "schemaVersion" | "timestamp">;
  return { schemaVersion: 1, timestamp: new Date().toISOString(), ...safe };
}
