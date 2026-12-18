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
const RESET_KEY_PATTERN =
  /^reset-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REQUEST_ID_PATTERN = /^req_[a-zA-Z0-9_-]{8,64}$/;
const MAX_REALTIME_BROADCAST_BYTES = 16 * 1024;

async function readBoundedRequestText(
  request: Request,
  maxBytes: number,
): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder().decode(body);
}

export interface RealtimeEnv {
  REALTIME: DurableObjectNamespace;
}

/**
 * Keep one live socket per authenticated user. A replaced socket is closed
 * before it is forgotten so reconnects do not leave orphaned connections
 * inside the Durable Object.
 */
export function registerRealtimeSession(
  sessions: Map<string, WebSocket>,
  userId: string,
  socket: WebSocket,
): void {
  const previous = sessions.get(userId);

  if (previous && previous !== socket) {
    sessions.delete(userId);

    try {
      previous.close(1000, "Replaced by a newer session");
    } catch {
      // A closing socket must not prevent the new session from registering.
    }
  }

  sessions.set(userId, socket);

  const removeIfCurrent = () => {
    if (sessions.get(userId) === socket) {
      sessions.delete(userId);
    }
  };

  socket.addEventListener("close", removeIfCurrent);
  socket.addEventListener("error", removeIfCurrent);
}

/** Send a broadcast and return the number of sockets that accepted it. */
export function broadcastRealtimeSessions(
  sessions: Map<string, WebSocket>,
  message: string,
): number {
  let delivered = 0;

  for (const [userId, socket] of sessions) {
    try {
      socket.send(message);
      delivered += 1;
    } catch {
      if (sessions.get(userId) === socket) {
        sessions.delete(userId);
      }
    }
  }

  return delivered;
}

export class HadirRealtime {
  private readonly sessions = new Map<string, WebSocket>();

  constructor(private readonly state: DurableObjectState) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/reset-lock/acquire" && request.method === "POST") {
      const body = (await request.json().catch(() => null)) as {
        key?: unknown;
        requestId?: unknown;
        mode?: unknown;
      } | null;

      const key = typeof body?.key === "string" ? body.key : "";
      const requestId =
        typeof body?.requestId === "string" ? body.requestId : "";
      const mode = body?.mode;

      if (
        !RESET_KEY_PATTERN.test(key) ||
        !REQUEST_ID_PATTERN.test(requestId) ||
        !["operational", "full"].includes(String(mode))
      ) {
        return Response.json(
          { ok: false, state: "invalid" },
          { status: 400 },
        );
      }

      const now = Date.now();
      const result = await this.state.storage.transaction(async (txn) => {
        const storedRecords = await txn.list<ResetIdempotencyRecord>({
          prefix: RESET_RECORD_PREFIX,
          limit: 100,
        });

        for (const [storedKey, storedRecord] of storedRecords) {
          if (storedRecord.expiresAt <= now) {
            await txn.delete(storedKey);
          }
        }

        const recordKey = RESET_RECORD_PREFIX + key;
        const existing = await txn.get<ResetIdempotencyRecord>(recordKey);

        if (existing && existing.expiresAt > now) {
          if (existing.mode !== mode) {
            return { state: "key_conflict" };
          }

          if (
            existing.status === "completed" ||
            existing.status === "failed"
          ) {
            return {
              state: "replay",
              response: existing.response,
              status: existing.status,
              httpStatus: existing.httpStatus,
            };
          }

          return { state: "in_progress" };
        }

        const active = await txn.get<ActiveResetLock>(RESET_ACTIVE_KEY);

        if (active && active.expiresAt > now) {
          return { state: "busy" };
        }

        const record: ResetIdempotencyRecord = {
          key,
          requestId,
          mode: mode as "operational" | "full",
          status: "running",
          createdAt: now,
          expiresAt: now + RESET_RECORD_TTL_MS,
        };

        await txn.put(RESET_ACTIVE_KEY, {
          key,
          requestId,
          expiresAt: now + RESET_LOCK_TTL_MS,
        } satisfies ActiveResetLock);
        await txn.put(recordKey, record);

        return { state: "acquired" };
      });

      const status =
        result.state === "acquired" || result.state === "replay" ? 200 : 409;

      return Response.json({ ok: true, ...result }, { status });
    }

    if (url.pathname === "/reset-lock/finish" && request.method === "POST") {
      const body = (await request.json().catch(() => null)) as {
        key?: unknown;
        requestId?: unknown;
        status?: unknown;
        response?: unknown;
        httpStatus?: unknown;
      } | null;

      const key = typeof body?.key === "string" ? body.key : "";
      const requestId =
        typeof body?.requestId === "string" ? body.requestId : "";
      const status = body?.status;

      if (
        !RESET_KEY_PATTERN.test(key) ||
        !REQUEST_ID_PATTERN.test(requestId) ||
        !["completed", "failed"].includes(String(status))
      ) {
        return Response.json({ ok: false }, { status: 400 });
      }

      const now = Date.now();
      const finished = await this.state.storage.transaction(async (txn) => {
        const recordKey = RESET_RECORD_PREFIX + key;
        const existing = await txn.get<ResetIdempotencyRecord>(recordKey);

        if (
          !existing ||
          existing.requestId !== requestId ||
          existing.status !== "running"
        ) {
          return false;
        }

        const httpStatus =
          Number.isInteger(body?.httpStatus) &&
          [200, 207, 500].includes(Number(body.httpStatus))
            ? Number(body.httpStatus)
            : status === "failed"
              ? 500
              : 200;

        await txn.put(
          recordKey,
          {
            ...existing,
            status: status as "completed" | "failed",
            response: body?.response,
            httpStatus,
            expiresAt: now + RESET_RECORD_TTL_MS,
          } satisfies ResetIdempotencyRecord,
        );

        const active = await txn.get<ActiveResetLock>(RESET_ACTIVE_KEY);

        if (active?.key === key && active.requestId === requestId) {
          await txn.delete(RESET_ACTIVE_KEY);
        }

        return true;
      });

      return Response.json(
        { ok: finished },
        { status: finished ? 200 : 409 },
      );
    }

    if (url.pathname === "/connect" && request.method === "GET") {
      const userId = url.searchParams.get("userId");

      if (!userId) {
        return new Response("Missing userId", { status: 400 });
      }

      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];

      server.accept();
      registerRealtimeSession(this.sessions, userId, server);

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
      const contentType = request.headers.get("content-type") || "";
      if (!contentType.toLowerCase().includes("application/json")) {
        return new Response("Unsupported content type", { status: 415 });
      }

      const declaredLength = Number(request.headers.get("content-length"));
      if (
        Number.isFinite(declaredLength) &&
        declaredLength > MAX_REALTIME_BROADCAST_BYTES
      ) {
        return new Response("Payload too large", { status: 413 });
      }

      const bodyText = await readBoundedRequestText(
        request,
        MAX_REALTIME_BROADCAST_BYTES,
      );
      if (bodyText === null) {
        return new Response("Payload too large or missing", { status: 413 });
      }

      let payload: unknown;
      try {
        payload = JSON.parse(bodyText);
      } catch {
        return new Response("Invalid payload", { status: 400 });
      }

      if (
        !payload ||
        typeof payload !== "object" ||
        Array.isArray(payload)
      ) {
        return new Response("Invalid payload", { status: 400 });
      }

      const message = JSON.stringify(payload);
      const delivered = broadcastRealtimeSessions(this.sessions, message);

      return Response.json({ ok: true, delivered });
    }

    return new Response("Not found", { status: 404 });
  }
}
