import assert from "node:assert/strict";
import test from "node:test";
import {
  broadcastScopedRealtimeSessions,
  type RealtimeAudience,
  type RealtimeSession,
} from "../../src/realtime";
import {
  broadcastScopedRealtimeEvent,
  resolveRealtimeScope,
  realtimeShardIndex,
  realtimeShardName,
  realtimeShardNames,
} from "../../src/realtime-routing";

class FakeSocket extends EventTarget {
  readyState = 1;
  bufferedAmount = 0;
  messages: string[] = [];
  send(message: string) { this.messages.push(message); }
  close() { this.readyState = 3; }
}

function findUsersInDistinctShards(count: number): string[] {
  const selected = new Map<number, string>();
  for (let index = 0; index < 10_000 && selected.size < count; index += 1) {
    const userId = `user-${index}`;
    const shard = realtimeShardIndex(userId);
    if (!selected.has(shard)) selected.set(shard, userId);
  }
  assert.equal(selected.size, count);
  return [...selected.values()];
}

test("deterministic user routing is stable and spreads identities across shards", () => {
  const names = realtimeShardNames();
  assert.equal(names.length, 32);
  assert.equal(realtimeShardName("user-unique"), realtimeShardName("user-unique"));
  assert.notEqual(realtimeShardIndex("user-unique"), realtimeShardIndex("another-user"));
  assert.ok(findUsersInDistinctShards(12).every((userId) => names.includes(realtimeShardName(userId))));
});

test("integration fan-out across 32 shards isolates tenants and scoped branches", async () => {
  const shardSessions = new Map<string, Map<string, { session: RealtimeSession; socket: WebSocket }>>();
  const sockets: FakeSocket[] = [];
  for (const name of realtimeShardNames()) shardSessions.set(name, new Map());

  const addUser = (userId: string, organizationId: string, branchId: string | null, role = "staff") => {
    const socket = new FakeSocket();
    sockets.push(socket);
    const shard = realtimeShardName(userId);
    shardSessions.get(shard)!.set(userId, {
      session: {
        connectionId: `${userId}-connection`,
        userId,
        organizationId,
        branchId,
        departmentId: null,
        role,
        authorizationExpiresAt: Date.now() + 60_000,
      },
      socket: socket as unknown as WebSocket,
    });
    return socket;
  };

  const userIds = findUsersInDistinctShards(6);
  const target = addUser(userIds[0], "org-a", "branch-a");
  const sameBranch = addUser(userIds[1], "org-a", "branch-a");
  const otherBranch = addUser(userIds[2], "org-a", "branch-b");
  const orgWideManager = addUser(userIds[3], "org-a", null, "manager");
  const otherOrganization = addUser(userIds[4], "org-b", "branch-a");
  const orgWideStaff = addUser(userIds[5], "org-a", null, "staff");

  const calls = new Map<string, number>();
  const namespace = {
    idFromName: (name: string) => name,
    get: (name: string) => ({
      fetch: async (_url: string, init: RequestInit) => {
        calls.set(name, (calls.get(name) || 0) + 1);
        const envelope = JSON.parse(String(init.body)) as {
          audience: RealtimeAudience;
          event: Record<string, unknown>;
        };
        const sessions = shardSessions.get(name)!;
        const result = broadcastScopedRealtimeSessions(sessions, envelope.audience, JSON.stringify(envelope.event));
        return Response.json({ ok: true, ...result });
      },
    }),
  };

  const result = await broadcastScopedRealtimeEvent(
    { REALTIME: namespace },
    { type: "cloud-data-changed", eventId: "evt-1", path: "/api/attendance" },
    { organizationId: "org-a", branchId: "branch-a", departmentId: null, role: "staff" },
  );

  assert.deepEqual(result, { ok: true, failedShards: 0, delivered: 3 });
  assert.equal(calls.size, 32);
  assert.ok([...calls.values()].every((count) => count === 1));
  assert.equal(target.messages.length, 1);
  assert.equal(sameBranch.messages.length, 1);
  assert.equal(orgWideManager.messages.length, 1);
  assert.equal(otherBranch.messages.length, 0);
  assert.equal(otherOrganization.messages.length, 0);
  assert.equal(orgWideStaff.messages.length, 0);
});

test("targeted device events are delivered only to the identified employee", async () => {
  const sessions = new Map<string, { session: RealtimeSession; socket: WebSocket }>();
  const target = new FakeSocket();
  const peer = new FakeSocket();
  const add = (userId: string, socket: FakeSocket) => sessions.set(userId, {
    session: { connectionId: userId, userId, organizationId: "org-a", branchId: "branch-a", departmentId: null, role: "staff", authorizationExpiresAt: Date.now() + 60_000 },
    socket: socket as unknown as WebSocket,
  });
  add("employee-1", target);
  add("employee-2", peer);
  const audience: RealtimeAudience = {
    organizationId: "org-a", branchId: "branch-a", departmentId: null,
    role: "manager", recipientUserId: "employee-1",
  };
  const result = broadcastScopedRealtimeSessions(sessions, audience, "{}" );
  assert.equal(result.delivered, 1);
  assert.equal(target.messages.length, 1);
  assert.equal(peer.messages.length, 0);
});

test("fan-out retries failed shards once with the same event ID and reports persistent failures", async () => {
  const names = realtimeShardNames();
  const transientFailure = names[0];
  const persistentFailure = names[1];
  const attempts = new Map<string, number>();
  const eventIds = new Set<string>();
  const namespace = {
    idFromName: (name: string) => name,
    get: (name: string) => ({
      fetch: async (_url: string, init: RequestInit) => {
        attempts.set(name, (attempts.get(name) || 0) + 1);
        const envelope = JSON.parse(String(init.body)) as { event: { eventId: string } };
        eventIds.add(envelope.event.eventId);
        if (name === persistentFailure) return new Response("unavailable", { status: 503 });
        if (name === transientFailure && attempts.get(name) === 1) {
          return new Response("temporary failure", { status: 503 });
        }
        return Response.json({ delivered: 0 });
      },
    }),
  };

  const result = await broadcastScopedRealtimeEvent(
    { REALTIME: namespace },
    { type: "cloud-data-changed", eventId: "evt-retry" },
    { organizationId: "org-a", branchId: null, departmentId: null, role: "manager" },
  );
  assert.deepEqual(result, { ok: false, failedShards: 1, delivered: 0 });
  assert.equal(attempts.get(transientFailure), 2);
  assert.equal(attempts.get(persistentFailure), 2);
  assert.ok(names.slice(2).every((name) => attempts.get(name) === 1));
  assert.deepEqual([...eventIds], ["evt-retry"]);
});

test("recipient-specific events call only the recipient's deterministic shard", async () => {
  const calls: string[] = [];
  const namespace = {
    idFromName: (name: string) => name,
    get: (name: string) => ({
      fetch: async () => {
        calls.push(name);
        return Response.json({ delivered: 1 });
      },
    }),
  };

  const result = await broadcastScopedRealtimeEvent(
    { REALTIME: namespace },
    { type: "employee-device-unbound", eventId: "evt-targeted" },
    { organizationId: "org-a", branchId: "branch-a", departmentId: null, role: "staff" },
    "employee-1",
  );

  assert.deepEqual(result, { ok: true, failedShards: 0, delivered: 1 });
  assert.deepEqual(calls, [realtimeShardName("employee-1")]);
});

test("realtime scope comes only from an active persisted identity and fails closed", async () => {
  let query = "";
  let boundId = "";
  const db = {
    prepare(sql: string) {
      query = sql;
      return {
        bind(id: string) {
          boundId = id;
          return {
            first: async () => ({
              organization_id: "org-from-db",
              branch_id: "branch-from-db",
              department_id: null,
              status: "active",
            }),
          };
        },
      };
    },
  };
  const resolved = await resolveRealtimeScope(db, { id: "staff-1", role: "staff" });
  assert.deepEqual(resolved, {
    organizationId: "org-from-db",
    branchId: "branch-from-db",
    departmentId: null,
    role: "staff",
  });
  assert.match(query, /FROM employees/);
  assert.equal(boundId, "staff-1");

  const inactiveDb = {
    prepare: () => ({ bind: () => ({ first: async () => ({
      organization_id: "org-from-db", status: "disabled",
    }) }) }),
  };
  assert.equal(await resolveRealtimeScope(inactiveDb, { id: "staff-1", role: "staff" }), null);
  assert.equal(await resolveRealtimeScope(db, { id: "staff-1", role: "unknown" }), null);
  assert.equal(await resolveRealtimeScope(db, { id: " ".repeat(201), role: "staff" }), null);
});
