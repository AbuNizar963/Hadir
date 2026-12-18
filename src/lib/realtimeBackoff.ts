const BASE_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 30_000;

/**
 * Returns an equal-jitter exponential reconnect delay.
 *
 * Equal jitter keeps retries from synchronizing across clients while avoiding
 * near-zero retry loops. The attempt count may grow indefinitely; the delay
 * remains capped at the configured maximum.
 */
export function getRealtimeReconnectDelay(
  attempt: number,
  random: () => number = Math.random,
): number {
  const safeAttempt = Number.isFinite(attempt)
    ? Math.max(0, Math.floor(attempt))
    : 0;
  const exponent = Math.min(safeAttempt, 30);
  const ceiling = Math.min(
    MAX_RECONNECT_DELAY_MS,
    BASE_RECONNECT_DELAY_MS * 2 ** exponent,
  );
  const floor = Math.ceil(ceiling / 2);
  const sample = random();
  const normalizedSample = Number.isFinite(sample)
    ? Math.min(1, Math.max(0, sample))
    : 0.5;

  return Math.min(
    ceiling,
    floor + Math.floor(normalizedSample * (ceiling - floor + 1)),
  );
}
