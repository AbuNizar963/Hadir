import assert from "node:assert/strict";
import test from "node:test";
import {
  broadcastRealtimeSessions,
  HadirRealtime,
  registerRealtimeSession,
} from "../../src/realtime.ts";

class MemoryStorage {
  private values = new Map<string, unknown>();
  private tail: Promise<void> = Promise.resolve();

  async get<T>(key: string): Promise<T | undefined> {
    return this.values.get(key) as T | undefined;
  }
  async put<T>(key: string, value: T): Promise<void> {
    this.values.set(key, value);
  }
  async delete(key: string): Promise<boolean> {
    return this.values.delete(key);
  }
  async list<T>(options: { prefix?: string; limit?: number } = {}): Promise<Map<string, T>> {
    const entries = [...this.values.entries()]
      .filter(([key]) => !options.prefix || key.startsWith(options.prefix))
      .slice(0, options.limit || 1000) as Array<[string, T]>;
    return new Map(entries);
  }
  async transaction<T>(callback: (txn: this) => Promise<T>): Promise<T> {
    let release!: () => void;
    const previous = this.tail;
    this.tail = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try { return await callback(this); }
    finally { release(); }
  }
}

function coordinator() {
  const storage = new MemoryStorage();
  const instance = new HadirRealtime({ storage } as any);
  return { storage, instance };
}

const key = "reset-123e4567-e89b-42d3-a456-426614174000";
const requestId = "req_12345678";

async function post(instance: HadirRealtime, path: string, body: unknown) {
  const response = await instance.fetch(new Request("https://realtime" + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
  return { status: response.status, body: await response.json() as any };
}

test("reset idempotency serializes concurrent keys and replays completed response", async () => {
  const { instance } = coordinator();
  const contenders = [
    { key, requestId, mode: "operational" },
    { key: "reset-123e4567-e89b-42d3-b456-426614174001", requestId: "req_abcdefgh", mode: "full" },
  ];
  const results = await Promise.all(contenders.map((item) =>
    post(instance, "/reset-lock/acquire", item)
  ));
  const acquiredIndex = results.findIndex((result) => result.body.state === "acquired");
  assert.notEqual(acquiredIndex, -1);
  assert.equal(results.filter((result) => result.body.state === "acquired").length, 1);
  assert.equal(results.filter((result) => result.body.state === "busy").length, 1);

  const active = contenders[acquiredIndex];
  const duplicate = await post(instance, "/reset-lock/acquire", {
    key: active.key,
    requestId: "req_87654321",
    mode: active.key === key ? "operational" : "full",
  });
  assert.equal(duplicate.body.state, "in_progress");

  const finished = await post(instance, "/reset-lock/finish", {
    key: active.key, requestId: active.requestId, status: "completed", httpStatus: 207,
    response: { ok: false, outcome: "partial", requestId: active.requestId },
  });
  assert.equal(finished.body.ok, true);

  const replay = await post(instance, "/reset-lock/acquire", {
    key: active.key, requestId: "req_abcdefgh",
    mode: active.key === key ? "operational" : "full",
  });
  assert.equal(replay.body.state, "replay");
  assert.equal(replay.body.httpStatus, 207);
  assert.deepEqual(replay.body.response, { ok: false, outcome: "partial", requestId: active.requestId });
  const wrongMode = await post(instance, "/reset-lock/acquire", {
    key: active.key,
    requestId: "req_abcdefgh",
    mode: active.key === key ? "full" : "operational",
  });
  assert.equal(wrongMode.body.state, "key_conflict");
});

test("reset idempotency rejects malformed keys and mismatched finish owners", async () => {
  const { instance } = coordinator();
  const invalid = await post(instance, "/reset-lock/acquire", { key: "reset-not-a-uuid", requestId, mode: "operational" });
  assert.equal(invalid.status, 400);

  const acquired = await post(instance, "/reset-lock/acquire", { key, requestId, mode: "operational" });
  assert.equal(acquired.body.state, "acquired");

  const mismatch = await post(instance, "/reset-lock/finish", {
    key, requestId: "req_87654321", status: "completed", response: { ok: true },
  });
  assert.equal(mismatch.status, 409);
});



test(
  "realtime reconnect closes the previous socket without removing the replacement",
  () => {
    class FakeSocket extends EventTarget {
      closed = false;

      close() {
        this.closed = true;
        this.dispatchEvent(new Event("close"));
      }

      send() {}
    }

    const sessions = new Map<string, FakeSocket>();
    const previous = new FakeSocket();
    const current = new FakeSocket();

    registerRealtimeSession(sessions as any, "employee-1", previous as any);
    registerRealtimeSession(sessions as any, "employee-1", current as any);

    assert.equal(previous.closed, true);
    assert.equal(sessions.get("employee-1"), current);

    previous.dispatchEvent(new Event("close"));
    assert.equal(sessions.get("employee-1"), current);

    current.dispatchEvent(new Event("close"));
    assert.equal(sessions.has("employee-1"), false);
  },
);

test(
  "realtime broadcast reports successful sends and removes failed sockets",
  () => {
    class FakeSocket {
      sent: string[] = [];

      constructor(private readonly shouldFail = false) {}

      addEventListener() {}

      send(message: string) {
        if (this.shouldFail) throw new Error("socket closed");
        this.sent.push(message);
      }
    }

    const sessions = new Map<string, FakeSocket>([
      ["employee-1", new FakeSocket()],
      ["employee-2", new FakeSocket(true)],
      ["employee-3", new FakeSocket()],
    ]);

    const delivered = broadcastRealtimeSessions(
      sessions as any,
      '{"type":"test"}',
    );

    assert.equal(delivered, 2);
    assert.equal(sessions.size, 2);
    assert.deepEqual(sessions.get("employee-1")?.sent, ['{"type":"test"}']);
  },
);
