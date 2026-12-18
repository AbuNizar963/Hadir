export const REALTIME_SHARD_COUNT = 32;
export const REALTIME_SHARD_PREFIX = "hadir-realtime-v1-shard-";

export type RealtimeScope = {
  organizationId: string;
  branchId: string | null;
  departmentId: string | null;
  role: string;
};

type ScopeRow = {
  organization_id?: string | null;
  branch_id?: string | null;
  department_id?: string | null;
  role?: string | null;
  status?: string | null;
};

type ScopeDatabase = {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
    };
  };
};

type RealtimeNamespace = {
  idFromName(name: string): unknown;
  get(id: unknown): {
    fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  };
};

export type ScopedRealtimeEnv = {
  REALTIME?: RealtimeNamespace;
};

export type RealtimeEvent = Record<string, unknown> & {
  type: "cloud-data-changed" | "employee-device-unbound";
};

export function realtimeShardIndex(
  userId: string,
  shardCount = REALTIME_SHARD_COUNT,
): number {
  if (!userId || !Number.isInteger(shardCount) || shardCount < 1) {
    throw new Error("Invalid realtime shard input");
  }

  // FNV-1a over UTF-16 code units. This mapping is deterministic across Workers.
  let hash = 0x811c9dc5;
  for (let index = 0; index < userId.length; index += 1) {
    hash ^= userId.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % shardCount;
}

export function realtimeShardName(userId: string): string {
  return `${REALTIME_SHARD_PREFIX}${String(realtimeShardIndex(userId)).padStart(2, "0")}`;
}

export function realtimeShardNames(): string[] {
  return Array.from(
    { length: REALTIME_SHARD_COUNT },
    (_, index) => `${REALTIME_SHARD_PREFIX}${String(index).padStart(2, "0")}`,
  );
}

/** Resolve authorization scope only from the authenticated actor's persisted row. */
export async function resolveRealtimeScope(
  db: ScopeDatabase,
  actor: { id?: unknown; role?: unknown } | null | undefined,
): Promise<RealtimeScope | null> {
  const userId = typeof actor?.id === "string" ? actor.id.trim() : "";
  const role = typeof actor?.role === "string" ? actor.role.toLowerCase() : "";
  if (!userId || userId.length > 200) return null;

  try {
    const row = role === "staff"
      ? await db.prepare(
          "SELECT organization_id,branch_id,department_id,status FROM employees WHERE id=? LIMIT 1",
        ).bind(userId).first<ScopeRow>()
      : ["owner", "manager", "supervisor"].includes(role)
        ? await db.prepare(
            "SELECT organization_id,branch_id,department_id,role,active FROM admin_accounts WHERE id=? LIMIT 1",
          ).bind(userId).first<ScopeRow & { active?: number }>()
        : null;

    if (!row?.organization_id || !String(row.organization_id).trim()) return null;
    if (role === "staff" && row.status !== "active") return null;
    if (role !== "staff" && (!row || (row as ScopeRow & { active?: number }).active !== 1)) return null;
    if (role !== "staff" && String(row.role || "").toLowerCase() !== role) return null;

    return {
      organizationId: String(row.organization_id),
      branchId: row.branch_id ? String(row.branch_id) : null,
      departmentId: row.department_id ? String(row.department_id) : null,
      role,
    };
  } catch {
    return null;
  }
}

function responseOk(response: Response): boolean {
  return response.ok;
}

/**
 * Best-effort, bounded fan-out. Failed shard calls are retried once with the
 * same event ID; this is not durable delivery and may duplicate if a request
 * delivered before its response was lost. Consumers deduplicate eventId.
 */
export async function broadcastScopedRealtimeEvent(
  env: ScopedRealtimeEnv,
  event: RealtimeEvent,
  scope: RealtimeScope,
  recipientUserId?: string,
): Promise<{ ok: boolean; failedShards: number; delivered: number }> {
  if (!env.REALTIME || !scope.organizationId || !event?.type) {
    return {
      ok: false,
      failedShards: recipientUserId ? 1 : REALTIME_SHARD_COUNT,
      delivered: 0,
    };
  }

  const eventId = typeof event.eventId === "string" && event.eventId
    ? event.eventId
    : crypto.randomUUID();
  const stampedEvent = { ...event, eventId };
  const audience = {
    organizationId: scope.organizationId,
    branchId: scope.branchId,
    departmentId: scope.departmentId,
    role: scope.role,
    ...(recipientUserId ? { recipientUserId } : {}),
  };
  const body = JSON.stringify({ audience, event: stampedEvent });
  // A recipient-specific event has exactly one destination shard; avoid a 32-way fan-out.
  const names = recipientUserId
    ? [realtimeShardName(recipientUserId)]
    : realtimeShardNames();

  const send = async (name: string): Promise<number> => {
    try {
      const stub = env.REALTIME!.get(env.REALTIME!.idFromName(name));
      const response = await stub.fetch("https://realtime/broadcast", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      if (!responseOk(response)) return -1;
      const result = await response.json().catch(() => null) as { delivered?: unknown } | null;
      return typeof result?.delivered === "number" ? result.delivered : 0;
    } catch {
      return -1;
    }
  };

  const firstPass = await Promise.all(names.map(send));
  const retryIndexes = firstPass
    .map((result, index) => result < 0 ? index : -1)
    .filter((index) => index >= 0);
  // One bounded retry with per-shard jitter avoids synchronized retry bursts.
  const retries = await Promise.all(retryIndexes.map(async (index) => {
    const retryDelayMs = 100 + Math.floor(Math.random() * 200);
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    return send(names[index]);
  }));
  let delivered = firstPass.reduce((sum, result) => sum + Math.max(0, result), 0);
  let failedShards = 0;
  for (let index = 0; index < retryIndexes.length; index += 1) {
    if (retries[index] < 0) failedShards += 1;
    else delivered += retries[index];
  }

  return { ok: failedShards === 0, failedShards, delivered };
}
