import { test } from "node:test";
import assert from "node:assert/strict";
import { getNotificationRecipients } from "../../src/notification-settings-api";

test("recipient lookup logs database failures and remains fail-closed", async () => {
  const originalError = console.error;
  const logged: unknown[][] = [];
  console.error = (...args: unknown[]) => {
    logged.push(args);
  };

  try {
    const database = {
      prepare() {
        throw Object.assign(new Error("sensitive database detail"), {
          code: "D1_ERROR",
        });
      },
    } as any;

    const recipients = await getNotificationRecipients(database, "employee-1", [
      "manager",
    ]);

    assert.deepEqual(recipients, []);
    assert.equal(logged.length, 1);
    assert.equal(
      logged[0][0],
      "[notification-settings:recipient-query-failed]",
    );
    assert.deepEqual(JSON.parse(String(logged[0][1])), {
      name: "Error",
      code: "D1_ERROR",
    });
    assert.equal(JSON.stringify(logged).includes("sensitive database detail"), false);
  } finally {
    console.error = originalError;
  }
});
