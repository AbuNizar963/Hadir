import assert from "node:assert/strict";
import test from "node:test";
import {
  HadirRealtime,
  broadcastRealtimeSessions,
  registerRealtimeSession,
} from "../../src/realtime";

function createRealtime() {
  return new HadirRealtime({} as DurableObjectState);
}

function broadcastRequest(body: string, contentType = "application/json") {
  return new Request("https://realtime/broadcast", {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });
}

test("realtime broadcast accepts bounded JSON objects", async () => {
  const realtime = createRealtime();
  const response = await realtime.fetch(
    broadcastRequest(JSON.stringify({ type: "cloud-data-changed" })),
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, delivered: 0 });
});

test("realtime broadcast rejects bodies larger than 16 KiB", async () => {
  const realtime = createRealtime();
  const response = await realtime.fetch(
    broadcastRequest(JSON.stringify({ payload: "x".repeat(17 * 1024) })),
  );

  assert.equal(response.status, 413);
});

test("realtime broadcast rejects unsupported content types", async () => {
  const realtime = createRealtime();
  const response = await realtime.fetch(
    broadcastRequest("{}", "text/plain"),
  );

  assert.equal(response.status, 415);
});

test("realtime broadcast rejects malformed and non-object JSON payloads", async () => {
  const realtime = createRealtime();

  const malformed = await realtime.fetch(broadcastRequest("{"));
  assert.equal(malformed.status, 400);

  const arrayPayload = await realtime.fetch(broadcastRequest("[]"));
  assert.equal(arrayPayload.status, 400);

  const nullPayload = await realtime.fetch(broadcastRequest("null"));
  assert.equal(nullPayload.status, 400);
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

class FakeWebSocket extends EventTarget {
  closed = false;
  sent: string[] = [];
  shouldThrowOnSend = false;

  send(message: string) {
    if (this.shouldThrowOnSend) throw new Error("socket is closed");
    this.sent.push(message);
  }

  close() {
    this.closed = true;
  }
}

test("realtime session replacement closes the old socket without deleting the new one", () => {
  const sessions = new Map<string, WebSocket>();
  const previous = new FakeWebSocket();
  const current = new FakeWebSocket();

  registerRealtimeSession(sessions, "user-1", previous as unknown as WebSocket);
  registerRealtimeSession(sessions, "user-1", current as unknown as WebSocket);

  assert.equal(previous.closed, true);
  assert.equal(sessions.get("user-1"), current as unknown as WebSocket);

  previous.dispatchEvent(new Event("close"));
  assert.equal(sessions.get("user-1"), current as unknown as WebSocket);

  current.dispatchEvent(new Event("close"));
  assert.equal(sessions.has("user-1"), false);
});

test("realtime broadcast removes only sockets that fail to accept a message", () => {
  const sessions = new Map<string, WebSocket>();
  const healthy = new FakeWebSocket();
  const failed = new FakeWebSocket();
  failed.shouldThrowOnSend = true;

  sessions.set("healthy-user", healthy as unknown as WebSocket);
  sessions.set("failed-user", failed as unknown as WebSocket);

  const delivered = broadcastRealtimeSessions(
    sessions,
    JSON.stringify({ type: "cloud-data-changed" }),
  );

  assert.equal(delivered, 1);
  assert.equal(healthy.sent.length, 1);
  assert.equal(sessions.has("healthy-user"), true);
  assert.equal(sessions.has("failed-user"), false);
});
