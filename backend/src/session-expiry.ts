export const SESSION_IDLE_TIMEOUT_MS = 6 * 30 * 24 * 60 * 60 * 1000;
export const SESSION_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

/** Return true for missing, malformed, idle, or over-age session timestamps. */
export function isSessionExpired(
  createdAtValue: unknown,
  lastSeenAtValue: unknown,
  now = Date.now(),
): boolean {
  const createdAt = Date.parse(String(createdAtValue ?? ""));
  const lastSeenAt = Date.parse(String(lastSeenAtValue ?? ""));
  return (
    !Number.isFinite(createdAt) ||
    !Number.isFinite(lastSeenAt) ||
    now - createdAt > SESSION_MAX_AGE_MS ||
    now - lastSeenAt > SESSION_IDLE_TIMEOUT_MS
  );
}
