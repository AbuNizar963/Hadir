
type ResetIdempotencyRecord = {
  key: string;
  requestId: string;
  mode: "operational" | "full";
  status: "running" | "completed" | "failed";
  createdAt: number;
  expiresAt: number;
  response?: unknown;
  httpStatus?: number;
};

type ActiveResetLock = {
  key: string;
  requestId: string;
  expiresAt: number;
};

const RESET_RECORD_PREFIX = "reset:idempotency:";
const RESET_ACTIVE_KEY = "reset:active";
const RESET_RECORD_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_LOCK_TTL_MS = 2 * 60 * 60 * 1000;
const RESET_KEY_PATTERN = /^reset-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REQUEST_ID_PATTERN = /^req_[a-zA-Z0-9_-]{8,64}$/;

export interface RealtimeEnv {
  REALTIME: DurableObjectNamespace;
}

export class HadirRealtime {
  private readonly sessions = new Map<string, WebSocket>();

  constructor(private readonly state: DurableObjectState) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/reset-lock/acquire" && request.method === "POST") {
      const body = await request.json().catch(() => null) as { key?: unknown; requestId?: unknown; mode?: unknown } | null;
      const key = typeof body?.key === "string" ? body.key : "";
      const requestId = typeof body?.requestId === "string" ? body.requestId : "";
      const mode = body?.mode;
      if (!RESET_KEY_PATTERN.test(key) || !REQUEST_ID_PATTERN.test(requestId) || !["operational", "full"].includes(String(mode)))
        return Response.json({ ok: false, state: "invalid" }, { status: 400 });

      const now = Date.now();
      const result = await this.state.storage.transaction(async (txn) => {
        const storedRecords = await txn.list<ResetIdempotencyRecord>({ prefix: RESET_RECORD_PREFIX, limit: 100 });
        for (const [storedKey, storedRecord] of storedRecords) {
          if (storedRecord.expiresAt <= now) await txn.delete(storedKey);
        }
        const recordKey = RESET_RECORD_PREFIX + key;
        const existing = await txn.get<ResetIdempotencyRecord>(recordKey);
        if (existing && existing.expiresAt > now) {
          if (existing.mode !== mode) return { state: "key_conflict" };
          if (existing.status === "completed" || existing.status === "failed")
            return { state: "replay", response: existing.response, status: existing.status, httpStatus: existing.httpStatus };
          return { state: "in_progress" };
        }

        const active = await txn.get<ActiveResetLock>(RESET_ACTIVE_KEY);
        if (active && active.expiresAt > now)
          return { state: "busy" };

        const record: ResetIdempotencyRecord = {
          key, requestId, mode: mode as "operational" | "full", status: "running", createdAt: now,
          expiresAt: now + RESET_RECORD_TTL_MS,
        };
        await txn.put(RESET_ACTIVE_KEY, { key, requestId, expiresAt: now + RESET_LOCK_TTL_MS } satisfies ActiveResetLock);
        await txn.put(recordKey, record);
        return { state: "acquired" };
      });
      return Response.json({ ok: true, ...result }, { status: result.state === "acquired" || result.state === "replay" ? 200 : 409 });
    }

    if (url.pathname === "/reset-lock/finish" && request.method === "POST") {
      const body = await request.json().catch(() => null) as {
        key?: unknown; requestId?: unknown; status?: unknown; response?: unknown; httpStatus?: unknown;
      } | null;
      const key = typeof body?.key === "string" ? body.key : "";
      const requestId = typeof body?.requestId === "string" ? body.requestId : "";
      const status = body?.status;
      if (!RESET_KEY_PATTERN.test(key) || !REQUEST_ID_PATTERN.test(requestId) || !["completed", "failed"].includes(String(status)))
        return Response.json({ ok: false }, { status: 400 });

      const now = Date.now();
      const finished = await this.state.storage.transaction(async (txn) => {
        const recordKey = RESET_RECORD_PREFIX + key;
        const existing = await txn.get<ResetIdempotencyRecord>(recordKey);
        if (!existing || existing.requestId !== requestId || existing.status !== "running")
          return false;
        await txn.put(recordKey, {
          ...existing,
          status: status as "completed" | "failed",
          response: body?.response,
          httpStatus: Number.isInteger(body?.httpStatus) && [200, 207, 500].includes(Number(body?.httpStatus)) ? Number(body?.httpStatus) : status === "failed" ? 500 : 200,
          expiresAt: now + RESET_RECORD_TTL_MS,
        } satisfies ResetIdempotencyRecord);
        const active = await txn.get<ActiveResetLock>(RESET_ACTIVE_KEY);
        if (active?.key === key && active.requestId === requestId)
          await txn.delete(RESET_ACTIVE_KEY);
        return true;
      });
      return Response.json({ ok: finished }, { status: finished ? 200 : 409 });
    }

    if (url.pathname === "/connect" && request.method === "GET") {
      const userId = url.searchParams.get("userId");
      if (!userId) return new Response("Missing userId", { status: 400 });

      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      server.accept();
      this.sessions.set(userId, server);

      server.addEventListener("close", () => {
        if (this.sessions.get(userId) === server) this.sessions.delete(userId);
      });
      server.addEventListener("error", () => {
        if (this.sessions.get(userId) === server) this.sessions.delete(userId);
      });

      server.send(
        JSON.stringify({
          type: "connected",
          userId,
          timestamp: new Date().toISOString(),
        }),
      );
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/broadcast" && request.method === "POST") {
      const payload = await request.json().catch(() => null);
      if (!payload) return new Response("Invalid payload", { status: 400 });

      const message = JSON.stringify(payload);
      for (const [userId, socket] of this.sessions) {
        try {
          socket.send(message);
        } catch {
          this.sessions.delete(userId);
        }
      }
      return Response.json({ ok: true, delivered: this.sessions.size });
    }

    return new Response("Not found", { status: 404 });
  }
}
