import assert from "node:assert/strict";
import {
  getAttendanceDataQualityLabel,
  summarizeAttendanceDataQuality,
} from "../src/lib/attendanceDataQuality";

const summary = summarizeAttendanceDataQuality([
  { historicalDataQuality: "exact" },
  { historicalDataQuality: "reconstructed" },
  { historicalDataQuality: "reconstructed" },
  { historicalDataQuality: "incomplete" },
  { historicalDataQuality: null },
]);

assert.deepEqual(summary, {
  total: 5,
  exact: 1,
  reconstructed: 2,
  incomplete: 1,
  unknown: 1,
  needsReview: true,
});

assert.equal(
  summarizeAttendanceDataQuality([{ historicalDataQuality: "exact" }])
    .needsReview,
  false,
);
assert.equal(getAttendanceDataQualityLabel("exact"), "دقيق");
assert.equal(getAttendanceDataQualityLabel("reconstructed"), "معاد بناؤه");
assert.equal(getAttendanceDataQualityLabel("incomplete"), "غير مكتمل");
assert.equal(getAttendanceDataQualityLabel(null), "غير مصنف");

console.log("Attendance historical data quality summaries verified.");
