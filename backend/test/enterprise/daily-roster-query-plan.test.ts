import { test } from "node:test";
import assert from "node:assert/strict";
import { createTestDb } from "./d1";
import { dailyRosterMonthBounds, dailyRosterSnapshot } from "../../src/daily-roster-approval";

async function planDetails(
  db: ReturnType<typeof createTestDb>["d1"],
  sql: string,
  values: unknown[],
): Promise<string[]> {
  const result = await db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...values).all() as {
    results?: Array<{ detail?: string }>;
  };
  return (result.results || []).map((row) => String(row.detail || ""));
}

test("daily roster month bounds use an inclusive start and exclusive next-month boundary", () => {
  assert.deepEqual(dailyRosterMonthBounds("2026-01"), {
    startDate: "2026-01-01",
    endDate: "2026-02-01",
  });
  assert.deepEqual(dailyRosterMonthBounds("2026-12"), {
    startDate: "2026-12-01",
    endDate: "2027-01-01",
  });
  assert.throws(() => dailyRosterMonthBounds("2026-13"), RangeError);
  assert.throws(() => dailyRosterMonthBounds("2026-1"), RangeError);
});

test("monthly roster snapshots preserve month and specialty filtering while using the date index", async () => {
  const { DB, d1 } = createTestDb();
  d1.exec(`
    INSERT INTO daily_roster_assignments
      (id,roster_date,specialty,employee_id,position,phone,notes,sort_order,created_at,created_by,updated_at)
    VALUES
      ('before','2026-11-30','تمريض','employee-1','','','',0,'2026-11-30','test','2026-11-30'),
      ('dec-nursing','2026-12-01','تمريض','employee-1','مناوب','0501','','0','2026-12-01','test','2026-12-01'),
      ('dec-er','2026-12-31','طوارئ','employee-2','مناوب','0502','','1','2026-12-31','test','2026-12-31'),
      ('after','2027-01-01','تمريض','employee-3','','','',0,'2027-01-01','test','2027-01-01');
  `);

  const allDecember = await dailyRosterSnapshot(DB as any, "2026-12");
  const nursingDecember = await dailyRosterSnapshot(DB as any, "2026-12", ["تمريض"]);
  assert.equal(allDecember.count, 2);
  assert.equal(nursingDecember.count, 1);

  const details = await planDetails(
    d1,
    `SELECT roster_date,specialty,employee_id,position,phone,notes,sort_order
       FROM daily_roster_assignments
      WHERE roster_date>=? AND roster_date<?
      ORDER BY roster_date,specialty,sort_order,employee_id`,
    ["2026-12-01", "2027-01-01"],
  );
  assert.ok(
    details.some((detail) => detail.includes("SEARCH daily_roster_assignments") &&
      detail.includes("idx_daily_roster_assignments_month_specialty")),
    `Expected indexed month-range search; query plan: ${details.join(" | ")}`,
  );
});

test("monthly roster recipient queries use a bounded date search", async () => {
  const { d1 } = createTestDb();
  const queries = [
    {
      sql: `SELECT DISTINCT employee_id FROM daily_roster_assignments
             WHERE roster_date>=? AND roster_date<? ORDER BY employee_id`,
      values: ["2026-12-01", "2027-01-01"],
    },
    {
      sql: `SELECT DISTINCT employee_id FROM daily_roster_assignments
             WHERE roster_date>=? AND roster_date<? AND specialty IN (?,?)
             ORDER BY employee_id`,
      values: ["2026-12-01", "2027-01-01", "تمريض", "طوارئ"],
    },
  ];

  for (const query of queries) {
    const details = await planDetails(d1, query.sql, query.values);
    assert.ok(
      details.some((detail) => detail.includes("SEARCH daily_roster_assignments")),
      `Expected indexed date-range search; query plan: ${details.join(" | ")}`,
    );
  }
});
