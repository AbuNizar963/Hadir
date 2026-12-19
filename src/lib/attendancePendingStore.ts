export type PendingAttendanceStatus = "pending" | "expired" | "needs-review";

export type PendingAttendanceAttempt = {
  challengeId: string;
  type: "check-in" | "check-out";
  deviceId: string;
  createdAt: string;
  status: PendingAttendanceStatus;
};

export type NewPendingAttendanceAttempt = Omit<
  PendingAttendanceAttempt,
  "status"
>;

export interface PendingAttendanceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const STORAGE_PREFIX = "hadir.attendance.pending.v1";
const MAX_PENDING_ATTEMPTS = 20;
const COMPLETED_ATTEMPT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function storageKey(employeeId: string): string {
  return `${STORAGE_PREFIX}:${encodeURIComponent(employeeId.trim())}`;
}

function resolveStorage(
  storage?: PendingAttendanceStorage,
): PendingAttendanceStorage | null {
  if (storage) return storage;
  if (typeof window === "undefined") return null;

  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function isPendingAttendanceAttempt(
  value: unknown,
): value is PendingAttendanceAttempt {
  if (!value || typeof value !== "object") return false;
  const attempt = value as Record<string, unknown>;
  return (
    typeof attempt.challengeId === "string" &&
    attempt.challengeId.trim().length > 0 &&
    (attempt.type === "check-in" || attempt.type === "check-out") &&
    typeof attempt.deviceId === "string" &&
    attempt.deviceId.trim().length > 0 &&
    typeof attempt.createdAt === "string" &&
    Number.isFinite(Date.parse(attempt.createdAt)) &&
    (attempt.status === "pending" ||
      attempt.status === "expired" ||
      attempt.status === "needs-review")
  );
}

function readAttempts(
  employeeId: string,
  storage: PendingAttendanceStorage,
): PendingAttendanceAttempt[] {
  try {
    const raw = storage.getItem(storageKey(employeeId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isPendingAttendanceAttempt)
      .slice(0, MAX_PENDING_ATTEMPTS)
      .map(({ challengeId, type, deviceId, createdAt, status }) => ({
        challengeId,
        type,
        deviceId,
        createdAt,
        status,
      }));
  } catch {
    return [];
  }
}

/**
 * Remove only resolved attempts after the retention window. Unresolved
 * pending attempts are never discarded automatically because they may still
 * require server reconciliation after a prolonged outage.
 */
export function pruneCompletedAttendanceAttempts(
  employeeId: string,
  storage?: PendingAttendanceStorage,
  now = Date.now(),
): number {
  const resolved = resolveStorage(storage);
  const scope = employeeId.trim();
  if (!resolved || !scope || !Number.isFinite(now)) return 0;

  const current = readAttempts(scope, resolved);
  const next = current.filter((attempt) => {
    if (attempt.status === "pending") return true;
    return now - Date.parse(attempt.createdAt) <= COMPLETED_ATTEMPT_RETENTION_MS;
  });
  if (next.length === current.length) return 0;
  return writeAttempts(scope, next, resolved) ? current.length - next.length : 0;
}

function writeAttempts(
  employeeId: string,
  attempts: PendingAttendanceAttempt[],
  storage: PendingAttendanceStorage,
): boolean {
  try {
    storage.setItem(storageKey(employeeId), JSON.stringify(attempts));
    return true;
  } catch {
    return false;
  }
}

/**
 * Persist only the server-issued challenge reference and its identity scope.
 * GPS coordinates and QR values are intentionally never stored in browser
 * storage; the server reconstructs those fields from the challenge row.
 */
export function savePendingAttendanceAttempt(
  employeeId: string,
  attempt: NewPendingAttendanceAttempt,
  storage?: PendingAttendanceStorage,
): boolean {
  const resolved = resolveStorage(storage);
  const scope = employeeId.trim();
  if (
    !resolved ||
    !scope ||
    !attempt.challengeId.trim() ||
    (attempt.type !== "check-in" && attempt.type !== "check-out") ||
    !attempt.deviceId.trim() ||
    !Number.isFinite(Date.parse(attempt.createdAt))
  ) {
    return false;
  }

  pruneCompletedAttendanceAttempts(scope, resolved);
  const current = readAttempts(scope, resolved);
  const nextAttempt: PendingAttendanceAttempt = {
    challengeId: attempt.challengeId.trim(),
    type: attempt.type,
    deviceId: attempt.deviceId.trim(),
    createdAt: attempt.createdAt,
    status: "pending",
  };
  const existingIndex = current.findIndex(
    (item) => item.challengeId === nextAttempt.challengeId,
  );

  if (existingIndex >= 0) {
    const next = [...current];
    next[existingIndex] = nextAttempt;
    return writeAttempts(scope, next, resolved);
  }

  if (current.length >= MAX_PENDING_ATTEMPTS) return false;
  return writeAttempts(scope, [...current, nextAttempt], resolved);
}

export function listPendingAttendanceAttempts(
  employeeId: string,
  storage?: PendingAttendanceStorage,
): PendingAttendanceAttempt[] {
  const resolved = resolveStorage(storage);
  const scope = employeeId.trim();
  if (!resolved || !scope) return [];
  pruneCompletedAttendanceAttempts(scope, resolved);
  return readAttempts(scope, resolved);
}

export function updatePendingAttendanceAttempt(
  employeeId: string,
  challengeId: string,
  status: PendingAttendanceStatus,
  storage?: PendingAttendanceStorage,
): boolean {
  const resolved = resolveStorage(storage);
  const scope = employeeId.trim();
  if (!resolved || !scope || !challengeId.trim()) return false;

  const current = readAttempts(scope, resolved);
  let changed = false;
  const next = current.map((attempt) => {
    if (attempt.challengeId !== challengeId) return attempt;
    changed = attempt.status !== status;
    return { ...attempt, status };
  });

  return changed ? writeAttempts(scope, next, resolved) : false;
}

export function removePendingAttendanceAttempt(
  employeeId: string,
  challengeId: string,
  storage?: PendingAttendanceStorage,
): boolean {
  const resolved = resolveStorage(storage);
  const scope = employeeId.trim();
  if (!resolved || !scope || !challengeId.trim()) return false;

  const current = readAttempts(scope, resolved);
  const next = current.filter((attempt) => attempt.challengeId !== challengeId);
  return next.length !== current.length && writeAttempts(scope, next, resolved);
}

/**
 * A replay queue is scoped to the employee who created it. The caller must
 * re-check the live session before each request because shared-device
 * accounts can change while an asynchronous replay is in progress.
 */
export function isAttendanceReplayOwner(
  queuedEmployeeId: string,
  activeEmployeeId: string | null | undefined,
): boolean {
  const queued = queuedEmployeeId.trim();
  const active = String(activeEmployeeId || "").trim();
  return queued.length > 0 && active.length > 0 && queued === active;
}
