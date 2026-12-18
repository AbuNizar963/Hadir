import assert from "node:assert/strict";
import test from "node:test";
import { HadirRealtime } from "../../src/realtime";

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
