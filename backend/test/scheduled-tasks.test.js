import assert from "node:assert/strict";
import test from "node:test";
import {
  FIVE_MINUTE_MAINTENANCE_CRON,
  isMonthlyReportArchiveSchedule,
  MONTHLY_REPORT_ARCHIVE_CRON,
} from "../src/scheduled-tasks.js";

const monthlyNoonUtc = Date.parse("2026-12-01T12:00:00.000Z");

test("preserves the dedicated production monthly archive cron", () => {
  assert.equal(
    isMonthlyReportArchiveSchedule(MONTHLY_REPORT_ARCHIVE_CRON),
    true,
  );
  assert.equal(isMonthlyReportArchiveSchedule("0 * * * *"), false);
  assert.equal(isMonthlyReportArchiveSchedule(""), false);
  assert.equal(isMonthlyReportArchiveSchedule(undefined), false);
});

test("recognizes the monthly window within the staging five-minute cron", () => {
  assert.equal(
    isMonthlyReportArchiveSchedule(
      FIVE_MINUTE_MAINTENANCE_CRON,
      monthlyNoonUtc,
    ),
    true,
  );
  assert.equal(
    isMonthlyReportArchiveSchedule(
      FIVE_MINUTE_MAINTENANCE_CRON,
      Date.parse("2026-12-01T12:05:00.000Z"),
    ),
    false,
  );
  assert.equal(
    isMonthlyReportArchiveSchedule(
      FIVE_MINUTE_MAINTENANCE_CRON,
      Date.parse("2026-12-01T11:55:00.000Z"),
    ),
    false,
  );
  assert.equal(
    isMonthlyReportArchiveSchedule(
      FIVE_MINUTE_MAINTENANCE_CRON,
      Date.parse("2026-12-02T12:00:00.000Z"),
    ),
    false,
  );
  assert.equal(
    isMonthlyReportArchiveSchedule(
      FIVE_MINUTE_MAINTENANCE_CRON,
      Date.parse("2026-11-01T12:00:00.000Z"),
    ),
    true,
  );
  assert.equal(
    isMonthlyReportArchiveSchedule(FIVE_MINUTE_MAINTENANCE_CRON),
    false,
  );
});
