/**
 * Normalize the employee rotation rest-day field without treating zero as empty.
 * Zero is a valid value; only non-finite input falls back to the standard 7 days.
 */
export function normalizeRotationDaysOff(value: number): number {
  return Math.max(0, Number.isFinite(value) ? value : 7);
}
