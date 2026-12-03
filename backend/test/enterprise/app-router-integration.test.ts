import { test } from "node:test";
import assert from "node:assert/strict";
import app from "../../src/app";
import { createTestDb } from "./d1";

async function tokenHash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function authenticatedAppRequest(path: string) {
  const { DB, d1 } = createTestDb();
  d1.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_type TEXT NOT NULL,
      role TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      revoked_at TEXT
    );
  `);
  d1.exec(
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES('route-owner','owner','hash','مالك الاختبار','owner',1,'2026-01-01T00:00:00.000Z')",
  );
  const token = "app-router-integration-test-token";
  const hash = await tokenHash(token);
  await d1.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind(
    "route-session",
    "route-owner",
    "admin",
    "owner",
    hash,
    "2026-01-01T00:00:00.000Z",
    new Date().toISOString(),
  ).run();

  const response = await app.fetch(
    new Request(`https://hadir.local${path}`, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
    }),
    { DB: DB as any, APP_TIMEZONE: "Asia/Damascus" } as any,
    {} as ExecutionContext,
  );
  return response;
}

test("worker app dispatches authenticated enterprise routes with the resolved actor", async () => {
  const response = await authenticatedAppRequest("/api/enterprise/contract");
  assert.equal(response.status, 200);
  const body = await response.json() as { contractVersion?: string; engineVersion?: string };
  assert.ok(body.contractVersion);
  assert.ok(body.engineVersion);
});

test("worker app dispatches authenticated HR leave routes instead of returning the legacy 404", async () => {
  const response = await authenticatedAppRequest("/api/hr/leave-types");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(Array.isArray(body));
});

test("settings writes append immutable audit history and redact secret values", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_type TEXT NOT NULL,
      role TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      revoked_at TEXT
    );
  `);
  d1.exec(
    "INSERT INTO admin_accounts(id,username,password_hash,name,role,active,created_at) VALUES('settings-owner','settings-owner','hash','مالك الإعدادات','owner',1,'2026-01-01T00:00:00.000Z')",
  );
  const token = "settings-audit-integration-token";
  const hash = await tokenHash(token);
  const now = new Date().toISOString();
  await d1.prepare(
    "INSERT INTO auth_sessions(id,user_id,user_type,role,token_hash,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?)",
  ).bind("settings-session", "settings-owner", "admin", "owner", hash, now, now).run();

  const put = await app.fetch(
    new Request("https://hadir.local/api/settings", {
      method: "PUT",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        timezone: "Europe/Paris",
        weatherApiKey: "must-not-be-recorded",
        reason: "تحديث إعدادات الاختبار",
      }),
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(put.status, 200);
  const auditRows = await DB.prepare(
    "SELECT setting_key,previous_value,new_value,redacted,actor_id,reason FROM settings_audit_log ORDER BY setting_key",
  ).all<any>();
  assert.equal(auditRows.results.length, 2);
  const secret = auditRows.results.find((row: any) => row.setting_key === "weatherApiKey");
  assert.equal(secret.redacted, 1);
  assert.equal(secret.previous_value, null);
  assert.equal(secret.new_value, null);
  const timezone = auditRows.results.find((row: any) => row.setting_key === "timezone");
  assert.equal(timezone.new_value, JSON.stringify("Europe/Paris"));
  assert.equal(timezone.actor_id, "settings-owner");
  assert.equal(timezone.reason, "تحديث إعدادات الاختبار");

  const history = await app.fetch(
    new Request("https://hadir.local/api/settings/history?key=weatherApiKey", {
      headers: { authorization: `Bearer ${token}` },
    }),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(history.status, 200);
  const historyRows = await history.json() as Array<{ redacted: number; newValue: string | null }>;
  assert.equal(historyRows.length, 1);
  assert.equal(historyRows[0].redacted, 1);
  assert.equal(historyRows[0].newValue, null);

  assert.throws(
    () => d1.exec("UPDATE settings_audit_log SET reason='tampered'"),
    /append-only/,
  );
  assert.throws(
    () => d1.exec("DELETE FROM settings_audit_log"),
    /append-only/,
  );
});

test("worker app exposes the authenticated organization timezone to mobile clients", async () => {
  const response = await authenticatedAppRequest("/api/system/timezone");
  assert.equal(response.status, 200);
  const body = await response.json() as { timezone?: string; serverNow?: string };
  assert.equal(body.timezone, "Asia/Damascus");
  assert.ok(Number.isFinite(Date.parse(body.serverNow ?? "")));
});

test("worker app exposes a public compatibility gate for ordered frontend deployment", async () => {
  const { DB } = createTestDb();
  const response = await app.fetch(
    new Request("https://hadir.local/api/deployment/compatibility"),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(response.status, 200);
  const body = await response.json() as {
    ok?: boolean;
    apiVersion?: string;
    capabilities?: string[];
    missingSchema?: string[];
  };
  assert.equal(body.ok, true);
  assert.deepEqual(body.missingSchema, []);
  assert.equal(body.apiVersion, "hadir-api-0042");
  assert.ok(body.capabilities?.includes("hr-leave-lifecycle-v2"));
  assert.ok(body.capabilities?.includes("enterprise-api-v1"));
  assert.ok(body.capabilities?.includes("attendance-challenge-idempotency-v1"));
  assert.ok(body.capabilities?.includes("organization-server-clock-v1"));
  assert.ok(body.capabilities?.includes("versioned-settings-audit-v1"));
  assert.ok(body.capabilities?.includes("request-review-audit-v1"));
  assert.ok(body.capabilities?.includes("permission-time-intervals-v1"));
});

test("worker compatibility gate blocks release when employee lifecycle immutability triggers are missing", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec("DROP TRIGGER employee_lifecycle_immutable_update;");
  const response = await app.fetch(
    new Request("https://hadir.local/api/deployment/compatibility"),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(response.status, 503);
  const body = await response.json() as { ok?: boolean; missingSchema?: string[] };
  assert.equal(body.ok, false);
  assert.ok(body.missingSchema?.includes("employee_lifecycle_immutable_update"));
});

test("worker compatibility gate blocks release when permission interval schema is missing", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec("DROP TABLE request_time_intervals");
  const response = await app.fetch(
    new Request("https://hadir.local/api/deployment/compatibility"),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(response.status, 503);
  const body = await response.json() as { ok?: boolean; missingSchema?: string[] };
  assert.equal(body.ok, false);
  assert.ok(body.missingSchema?.includes("request_time_intervals"));
});

test("worker compatibility gate blocks release when a required D1 migration is missing", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec("DROP TABLE attendance_challenges;");
  const response = await app.fetch(
    new Request("https://hadir.local/api/deployment/compatibility"),
    { DB: DB as any } as any,
    {} as ExecutionContext,
  );
  assert.equal(response.status, 503);
  const body = await response.json() as { ok?: boolean; missingSchema?: string[] };
  assert.equal(body.ok, false);
  assert.ok(body.missingSchema?.includes("attendance_challenges"));
});
