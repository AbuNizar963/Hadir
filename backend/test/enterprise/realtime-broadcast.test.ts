import assert from "node:assert/strict";
import test from "node:test";
import {
  HadirRealtime,
  broadcastScopedRealtimeSessions,
  registerRealtimeSession,
  type RealtimeAudience,
  type RealtimeSession,
} from "../../src/realtime";

function createRealtime() {
  return new HadirRealtime({} as DurableObjectState);
}

const scope: RealtimeAudience = {
  organizationId: "org-a",
  branchId: "branch-a",
  departmentId: null,
  role: "manager",
};

function envelope(event: Record<string, unknown> = { type: "cloud-data-changed" }) {
  return JSON.stringify({ audience: scope, event: { eventId: "event-1", ...event } });
}

function broadcastRequest(body: string, contentType = "application/json") {
  return new Request("https://realtime/broadcast", {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });
}

function session(overrides: Partial<RealtimeSession> = {}): RealtimeSession {
  return {
    connectionId: crypto.randomUUID(),
    userId: "user-1",
    organizationId: "org-a",
    branchId: "branch-a",
    departmentId: null,
    role: "staff",
    authorizationExpiresAt: Date.now() + 60_000,
    ...overrides,
  };
}

class FakeWebSocket extends EventTarget {
  closed = false;
  sent: string[] = [];
  shouldThrowOnSend = false;
  readyState = 1;
  bufferedAmount = 0;
  closeCode = 1000;

  send(message: string) {
    if (this.shouldThrowOnSend) throw new Error("socket is closed");
    this.sent.push(message);
  }

  close(code = 1000) {
    this.closed = true;
    this.closeCode = code;
  }
}

test("realtime closes sockets when the persisted authorization lease expires", async () => {
  let closeCode = 0;
  let deletedAlarm = false;
  const attachedSession = session({
    authorizationExpiresAt: Date.now() + 20,
  });
  const socket = {
    deserializeAttachment: () => attachedSession,
    close: (code: number) => { closeCode = code; },
  };
  const state = {
    getWebSockets: () => [socket],
    storage: {
      setAlarm: async () => undefined,
      deleteAlarm: async () => { deletedAlarm = true; },
    },
  } as unknown as DurableObjectState;
  const realtime = new HadirRealtime(state);

  await new Promise((resolve) => setTimeout(resolve, 30));
  await realtime.alarm();

  assert.equal(closeCode, 1012);
  assert.equal(deletedAlarm, true);
});

test("realtime rejects restored sockets without an authorization lease", () => {
  let closeCode = 0;
  const socket = {
    deserializeAttachment: () => ({
      connectionId: "legacy-connection",
      userId: "user-1",
      organizationId: "org-a",
      branchId: "branch-a",
      departmentId: null,
      role: "staff",
    }),
    close: (code: number) => { closeCode = code; },
  };
  const state = {
    getWebSockets: () => [socket],
  } as unknown as DurableObjectState;

  new HadirRealtime(state);
  assert.equal(closeCode, 1012);
});

test("realtime broadcast accepts bounded scoped JSON objects", async () => {
  const realtime = createRealtime();
  const response = await realtime.fetch(broadcastRequest(envelope()));

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    delivered: 0,
    backpressured: 0,
    failed: 0,
  });
});

test("realtime broadcast rejects bodies larger than 16 KiB", async () => {
  const realtime = createRealtime();
  const response = await realtime.fetch(
    broadcastRequest(envelope({ type: "cloud-data-changed", payload: "x".repeat(17 * 1024) })),
  );

  assert.equal(response.status, 413);
});

test("realtime broadcast rejects unsupported content types", async () => {
  const realtime = createRealtime();
  const response = await realtime.fetch(broadcastRequest("{}", "text/plain"));
  assert.equal(response.status, 415);
});

test("realtime broadcast rejects malformed, non-object, unscoped, and unknown events", async () => {
  const realtime = createRealtime();
  assert.equal((await realtime.fetch(broadcastRequest("{"))).status, 400);
  assert.equal((await realtime.fetch(broadcastRequest("[]"))).status, 400);
  assert.equal((await realtime.fetch(broadcastRequest("null"))).status, 400);
  assert.equal((await realtime.fetch(broadcastRequest(JSON.stringify({ event: { type: "cloud-data-changed" } })))).status, 400);
  assert.equal((await realtime.fetch(broadcastRequest(envelope({ type: "arbitrary-sensitive-payload" })))).status, 400);
});

test("realtime broadcast rejects an oversized declared content length before reading", async () => {
  const realtime = createRealtime();
  const response = await realtime.fetch(
    new Request("https://realtime/broadcast", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(17 * 1024),
      },
      body: "{}",
    }),
  );
  assert.equal(response.status, 413);
});

test("one user can keep multiple device sockets and close events remove only their socket", () => {
  const sessions = new Map<string, { session: RealtimeSession; socket: WebSocket }>();
  const first = new FakeWebSocket();
  const second = new FakeWebSocket();
  registerRealtimeSession(sessions, session({ connectionId: "device-1" }), first as unknown as WebSocket);
  registerRealtimeSession(sessions, session({ connectionId: "device-2" }), second as unknown as WebSocket);
  assert.equal(sessions.size, 2);
  first.dispatchEvent(new Event("close"));
  assert.equal(sessions.size, 1);
  assert.equal(sessions.has("device-2"), true);
});

test("scoped broadcast isolates organizations, branches, and recipient users", () => {
  const sessions = new Map<string, { session: RealtimeSession; socket: WebSocket }>();
  const local = new FakeWebSocket();
  const otherOrg = new FakeWebSocket();
  const otherBranch = new FakeWebSocket();
  const wideManager = new FakeWebSocket();
  sessions.set("local", { session: session({ connectionId: "local" }), socket: local as unknown as WebSocket });
  sessions.set("other-org", { session: session({ connectionId: "other-org", organizationId: "org-b" }), socket: otherOrg as unknown as WebSocket });
  sessions.set("other-branch", { session: session({ connectionId: "other-branch", branchId: "branch-b" }), socket: otherBranch as unknown as WebSocket });
  sessions.set("wide-manager", { session: session({ connectionId: "wide-manager", role: "manager", branchId: null }), socket: wideManager as unknown as WebSocket });

  const result = broadcastScopedRealtimeSessions(sessions, scope, JSON.stringify({ type: "cloud-data-changed" }));
  assert.deepEqual(result, { delivered: 2, backpressured: 0, failed: 0 });
  assert.equal(local.sent.length, 1);
  assert.equal(wideManager.sent.length, 1);
  assert.equal(otherOrg.sent.length, 0);
  assert.equal(otherBranch.sent.length, 0);

  const targetResult = broadcastScopedRealtimeSessions(
    sessions,
    { ...scope, branchId: null, recipientUserId: "user-1" },
    JSON.stringify({ type: "employee-device-unbound" }),
  );
  assert.equal(targetResult.delivered, 3);
  assert.equal(wideManager.sent.length, 2);
});

test("slow sockets are closed instead of accumulating an unbounded send queue", () => {
  const sessions = new Map<string, { session: RealtimeSession; socket: WebSocket }>();
  const slow = new FakeWebSocket();
  slow.bufferedAmount = 300 * 1024;
  sessions.set("slow", { session: session({ connectionId: "slow" }), socket: slow as unknown as WebSocket });
  const result = broadcastScopedRealtimeSessions(sessions, scope, "event");
  assert.deepEqual(result, { delivered: 0, backpressured: 1, failed: 0 });
  assert.equal(slow.closed, true);
  assert.equal(slow.closeCode, 1013);
  assert.equal(sessions.size, 0);
});

test("stale sockets that cannot send are cleaned up", () => {
  const sessions = new Map<string, { session: RealtimeSession; socket: WebSocket }>();
  const failed = new FakeWebSocket();
  failed.shouldThrowOnSend = true;
  sessions.set("failed", { session: session({ connectionId: "failed" }), socket: failed as unknown as WebSocket });
  const result = broadcastScopedRealtimeSessions(sessions, scope, "event");
  assert.deepEqual(result, { delivered: 0, backpressured: 0, failed: 1 });
  assert.equal(sessions.has("failed"), false);
});
