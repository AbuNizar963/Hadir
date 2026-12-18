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

const MAX_CONNECTIONS_PER_SHARD = 5_000;
const MAX_CONNECTIONS_PER_USER = 5;
const MAX_SOCKET_BUFFERED_BYTES = 256 * 1024;
const REALTIME_EVENT_TYPES = new Set([
  "cloud-data-changed",
  "employee-device-unbound",
]);

export type RealtimeAudience = {
  organizationId: string;
  branchId: string | null;
  departmentId: string | null;
  role: string;
  recipientUserId?: string;
};

export type RealtimeSession = {
  connectionId: string;
  userId: string;
  organizationId: string;
  branchId: string | null;
  departmentId: string | null;
  role: string;
  /** Absolute authorization lease expiry; reconnect revalidates the D1-backed session. */
  authorizationExpiresAt: number;
};

const REALTIME_AUTHORIZATION_LEASE_MS = 2 * 60 * 1000;

function isAdministrator(role: string): boolean {
  return ["owner", "manager", "supervisor"].includes(role);
}

export function realtimeAudienceMatches(
  session: RealtimeSession,
  audience: RealtimeAudience,
): boolean {
  if (!audience.organizationId || session.organizationId !== audience.organizationId) return false;
  if (audience.recipientUserId && session.userId !== audience.recipientUserId) return false;
  if (
    audience.branchId &&
    session.branchId !== audience.branchId &&
    !(session.branchId === null && isAdministrator(session.role))
  ) return false;
  if (
    audience.departmentId &&
    session.departmentId !== audience.departmentId &&
    !(session.departmentId === null && isAdministrator(session.role))
  ) return false;
  return true;
}

/** Send to eligible sockets only; never queue for a slow consumer. */
export function broadcastScopedRealtimeSessions(
  sessions: Map<string, { session: RealtimeSession; socket: WebSocket }>,
  audience: RealtimeAudience,
  message: string,
): { delivered: number; backpressured: number; failed: number } {
  let delivered = 0;
  let backpressured = 0;
  let failed = 0;

  for (const [connectionId, entry] of sessions) {
    if (!realtimeAudienceMatches(entry.session, audience)) continue;
    try {
      if (entry.socket.readyState !== 1) {
        sessions.delete(connectionId);
        failed += 1;
        continue;
      }
      if (entry.socket.bufferedAmount > MAX_SOCKET_BUFFERED_BYTES) {
        entry.socket.close(1013, "Realtime backpressure limit exceeded");
        sessions.delete(connectionId);
        backpressured += 1;
        continue;
      }
      entry.socket.send(message);
      delivered += 1;
    } catch {
      sessions.delete(connectionId);
      failed += 1;
    }
  }
  return { delivered, backpressured, failed };
}

export function registerRealtimeSession(
  sessions: Map<string, { session: RealtimeSession; socket: WebSocket }>,
  session: RealtimeSession,
  socket: WebSocket,
): void {
  sessions.set(session.connectionId, { session, socket });
  const remove = () => sessions.delete(session.connectionId);
  socket.addEventListener("close", remove);
  socket.addEventListener("error", remove);
}

export class HadirRealtime {
  private readonly sessions = new Map<
    string,
    { session: RealtimeSession; socket: WebSocket }
  >();

  constructor(private readonly state: DurableObjectState) {
    if (typeof this.state.getWebSockets === "function") {
      for (const socket of this.state.getWebSockets()) {
        try {
          const session = socket.deserializeAttachment() as RealtimeSession;
          if (
            session?.connectionId && session.userId && session.organizationId &&
            session.role && Number.isFinite(session.authorizationExpiresAt) &&
            session.authorizationExpiresAt > Date.now()
          ) {
            this.sessions.set(session.connectionId, { session, socket });
          } else {
            socket.close(1012, "Realtime session requires reauthentication");
          }
        } catch {
          socket.close(1008, "Invalid realtime session state");
        }
      }
    }
  }

  webSocketClose(socket: WebSocket): void {
    this.removeSocket(socket);
  }

  webSocketError(socket: WebSocket): void {
    this.removeSocket(socket);
  }

  /** Close sockets whose short authorization lease expired; reconnect revalidates D1. */
  async alarm(): Promise<void> {
    this.expireStaleSessions(Date.now());
    await this.scheduleAuthorizationExpiryAlarm();
  }

  private expireStaleSessions(now: number): void {
    for (const [connectionId, entry] of this.sessions) {
      if (entry.session.authorizationExpiresAt > now) continue;
      this.sessions.delete(connectionId);
      try {
        entry.socket.close(1012, "Realtime authorization expired; reconnect");
      } catch {
        // The socket may already be closed; its session has still been removed.
      }
    }
  }

  private async scheduleAuthorizationExpiryAlarm(): Promise<void> {
    let nextExpiry = Number.POSITIVE_INFINITY;
    for (const { session } of this.sessions.values()) {
      nextExpiry = Math.min(nextExpiry, session.authorizationExpiresAt);
    }
    if (Number.isFinite(nextExpiry)) {
      await this.state.storage.setAlarm(nextExpiry);
    } else {
      await this.state.storage.deleteAlarm();
    }
  }

  private removeSocket(socket: WebSocket): void {
    for (const [connectionId, entry] of this.sessions) {
      if (entry.socket === socket) this.sessions.delete(connectionId);
    }
  }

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
      const organizationId = url.searchParams.get("organizationId");
      const role = url.searchParams.get("role") || "";
      const branchId = url.searchParams.get("branchId") || null;
      const departmentId = url.searchParams.get("departmentId") || null;

      if (
        !userId || userId.length > 200 || !organizationId ||
        !["staff", "owner", "manager", "supervisor"].includes(role)
      ) {
        return new Response("Missing userId", { status: 400 });
      }

      if (this.sessions.size >= MAX_CONNECTIONS_PER_SHARD) {
        return new Response("Realtime shard is at capacity", { status: 503 });
      }
      const userConnections = [...this.sessions.values()].filter(
        ({ session }) => session.userId === userId,
      ).length;
      if (userConnections >= MAX_CONNECTIONS_PER_USER) {
        return new Response("Too many connections for user", { status: 429 });
      }

      const session: RealtimeSession = {
        connectionId: crypto.randomUUID(),
        userId,
        organizationId,
        branchId,
        departmentId,
        role,
        authorizationExpiresAt: Date.now() + REALTIME_AUTHORIZATION_LEASE_MS,
      };

      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];

      server.serializeAttachment(session);
      if (typeof this.state.acceptWebSocket === "function") {
        this.state.acceptWebSocket(server);
      } else {
        server.accept();
      }
      registerRealtimeSession(this.sessions, session, server);
      try {
        await this.scheduleAuthorizationExpiryAlarm();
      } catch {
        this.removeSocket(server);
        server.close(1011, "Unable to schedule authorization expiry");
        return new Response("Realtime connection unavailable", { status: 503 });
      }

      server.send(
        JSON.stringify({
          type: "connected",
          eventId: crypto.randomUUID(),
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

      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return new Response("Invalid payload", { status: 400 });
      }

      const envelope = payload as {
        audience?: Partial<RealtimeAudience>;
        event?: unknown;
      };
      const audience = envelope.audience;
      const event = envelope.event;
      if (
        !audience || typeof audience.organizationId !== "string" ||
        !audience.organizationId || audience.organizationId.length > 200 ||
        (audience.branchId !== null && typeof audience.branchId !== "string") ||
        (audience.departmentId !== null && typeof audience.departmentId !== "string") ||
        !event || typeof event !== "object" || Array.isArray(event) ||
        !REALTIME_EVENT_TYPES.has(String((event as { type?: unknown }).type || ""))
      ) {
        return new Response("Invalid realtime event envelope", { status: 400 });
      }

      this.expireStaleSessions(Date.now());
      const message = JSON.stringify(event);
      const result = broadcastScopedRealtimeSessions(
        this.sessions,
        audience as RealtimeAudience,
        message,
      );

      return Response.json({ ok: true, ...result });
    }

    return new Response("Not found", { status: 404 });
  }
}
