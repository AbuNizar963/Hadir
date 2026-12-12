import assert from "node:assert/strict";
import test from "node:test";
import { validateCheckoutWindow } from "../../src/attendance-engine-commands";

function mockDb(options: {
  settings?: Array<{ key: string; value: string }>;
  earlyCheckoutMinutes?: number;
  requests?: Array<{ type: string; status: string; createdAt: string }>;
} = {}) {
  return {
    prepare(sql: string) {
      return {
        bind() {
          return {
            async all() {
              if (sql.includes("FROM settings")) return { results: options.settings || [] };
              if (sql.includes("FROM requests")) return { results: options.requests || [] };
              return { results: [] };
            },
            async first() {
              if (sql.includes("employee_checkout_policies")) {
                return options.earlyCheckoutMinutes == null
                  ? null
                  : { earlyCheckoutMinutes: options.earlyCheckoutMinutes };
              }
              return null;
            },
          };
        },
      };
    },
  } as any;
}

const shift = {
  start: new Date("2026-12-12T08:00:00.000Z"),
  end: new Date("2026-12-12T17:00:00.000Z"),
};

test("manual checkout obeys the disabled late-checkout policy", async () => {
  const result = await validateCheckoutWindow(
    mockDb(),
    "employee-1",
    new Date("2026-12-12T17:01:00.000Z"),
    shift,
    "UTC",
  );
  assert.equal(result.allowed, false);
  assert.match(result.error || "", /لا يسمح النظام/);
});

test("trusted scheduled automatic checkout can close after the scheduled end", async () => {
  const result = await validateCheckoutWindow(
    mockDb(),
    "employee-1",
    new Date("2026-12-12T22:00:00.000Z"),
    shift,
    "UTC",
    true,
  );
  assert.equal(result.allowed, true);
});

test("approved early checkout is matched by the configured local date, not the UTC date", async () => {
  const result = await validateCheckoutWindow(
    mockDb({
      requests: [{
        type: "checkout",
        status: "approved",
        createdAt: "2026-12-12T21:20:00.000Z",
      }],
    }),
    "employee-1",
    new Date("2026-12-12T21:30:00.000Z"),
    {
      start: new Date("2026-12-12T18:00:00.000Z"),
      end: new Date("2026-12-12T22:00:00.000Z"),
    },
    "Asia/Damascus",
  );
  assert.equal(result.allowed, true);
});
