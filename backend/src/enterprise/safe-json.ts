/**
 * Serialize API payloads without exposing runtime stack details.
 *
 * Error instances are reduced to a generic safe summary, and stack fields are
 * removed recursively from plain objects before the response is written.
 */
export function safeJsonStringify(value: unknown): string {
  return (
    JSON.stringify(value, (key, nestedValue: unknown) => {
      if (key === "stack" || key === "componentStack") return undefined;
      if (nestedValue instanceof Error) {
        return {
          name: nestedValue.name || "Error",
          message: "حدث خطأ داخلي.",
        };
      }
      return nestedValue;
    }) ?? "null"
  );
}
