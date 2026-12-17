export const SESSION_IDLE_TIMEOUT_MS = 6 * 30 * 24 * 60 * 60 * 1000;
export const SESSION_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
export const SESSION_COOKIE_MAX_AGE_SECONDS = SESSION_MAX_AGE_MS / 1000;
const SESSION_FUTURE_CLOCK_SKEW_MS = 5 * 60 * 1000;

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
    createdAt > now + SESSION_FUTURE_CLOCK_SKEW_MS ||
    lastSeenAt > now + SESSION_FUTURE_CLOCK_SKEW_MS ||
    now - createdAt > SESSION_MAX_AGE_MS ||
    now - lastSeenAt > SESSION_IDLE_TIMEOUT_MS
  );
}
