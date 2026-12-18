/**
 * Build an API-safe JSON value without carrying runtime stack details.
 *
 * Error objects are replaced before their properties can be serialized, and
 * stack-related keys are excluded at every depth. A fresh object is built so
 * caller-owned payloads are never modified.
 */
function sanitizeApiValue(
  value: unknown,
  ancestors: WeakSet<object>,
): unknown {
  if (value instanceof Error) {
    return {
      name: "Error",
      message: "حدث خطأ داخلي.",
    };
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  if (value instanceof URL) {
    return value.toString();
  }

  if (value === null || typeof value !== "object") {
    return value;
  }

  if (ancestors.has(value)) {
    return "[Circular]";
  }

  ancestors.add(value);

  try {
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeApiValue(item, ancestors));
    }

    const {
      stack: _stack,
      componentStack: _componentStack,
      stackTrace: _stackTrace,
      componentStackTrace: _componentStackTrace,
      stack_trace: _stackSnakeCase,
      component_stack_trace: _componentSnakeCase,
      ...recordWithoutStackDetails
    } = value as Record<string, unknown>;
    const safeRecord: Record<string, unknown> = Object.create(null);

    for (const [key, nestedValue] of Object.entries(recordWithoutStackDetails)) {
      // JSON.stringify invokes an own toJSON method before serializing an
      // object. Never copy that hook into the sanitized output: it could return
      // the original, unsanitized object and reintroduce private stack data.
      if (key === "toJSON") {
        continue;
      }

      const normalizedKey = key.replace(/[_-]/g, "").toLowerCase();
      if (
        normalizedKey === "stack" ||
        normalizedKey === "componentstack" ||
        normalizedKey === "stacktrace" ||
        normalizedKey === "componentstacktrace"
      ) {
        continue;
      }

      safeRecord[key] = sanitizeApiValue(nestedValue, ancestors);
    }

    return safeRecord;
  } finally {
    ancestors.delete(value);
  }
}

/**
 * Serialize API payloads after removing stack-trace-bearing values.
 */
export function safeJsonStringify(value: unknown): string {
  const safeValue = sanitizeApiValue(value, new WeakSet<object>());
  return JSON.stringify(safeValue) ?? "null";
}
