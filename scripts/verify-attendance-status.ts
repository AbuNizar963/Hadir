import assert from "node:assert/strict";
import {
  ATTENDANCE_STATUS_COLORS,
  getAttendanceDisplayStatus,
  getAttendanceStatusForegroundMap,
  getAttendanceStatusStyle,
  buildAttendanceStatusPrintCss,
} from "../src/lib/attendanceStatus";

assert.equal(
  getAttendanceDisplayStatus({
    status: "PRESENT",
    checkOutAt: "2026-12-11T13:00:00.000Z",
    checkOutOrigin: "ACTUAL",
    overtimeMinutes: 0,
  }),
  "CHECKOUT_ON_TIME",
);

assert.equal(
  getAttendanceDisplayStatus({
    status: "PRESENT",
    checkOutAt: "2026-12-11T13:00:00.000Z",
    checkOutOrigin: "SCHEDULED_OR_DERIVED",
    overtimeMinutes: 0,
  }),
  "SCHEDULED_CHECKOUT",
);

assert.equal(
  getAttendanceDisplayStatus({
    status: "PRESENT",
    checkOutAt: "2026-12-11T13:00:00.000Z",
    checkOutOrigin: null,
  }),
  "PRESENT",
);

assert.equal(
  getAttendanceDisplayStatus({
    status: "PRESENT",
    exceptionCode: "MISSING_CHECKOUT",
    checkOutAt: null,
  }),
  "MISSING_CHECKOUT",
);

assert.equal(
  getAttendanceDisplayStatus({
    status: "PRESENT",
    checkOutAt: "2026-12-11T13:00:00.000Z",
    checkOutOrigin: "ACTUAL",
    earlyLeaveMinutes: 12,
  }),
  "EARLY_LEAVE",
);

assert.notEqual(
  ATTENDANCE_STATUS_COLORS.PRESENT.foreground,
  ATTENDANCE_STATUS_COLORS.CHECKOUT_ON_TIME.foreground,
);
assert.notEqual(
  ATTENDANCE_STATUS_COLORS.CHECKOUT_ON_TIME.foreground,
  ATTENDANCE_STATUS_COLORS.SCHEDULED_CHECKOUT.foreground,
);
assert.equal(
  getAttendanceStatusForegroundMap().SCHEDULED_CHECKOUT,
  "var(--attendance-status-scheduled-checkout)",
);
assert.deepEqual(getAttendanceStatusStyle("PRESENT"), {
  color: "var(--attendance-status-present)",
});
assert.deepEqual(getAttendanceStatusStyle("UNKNOWN_STATUS"), {
  color: "var(--attendance-status-invalid)",
});
const attendancePrintCss = buildAttendanceStatusPrintCss();
assert.match(
  attendancePrintCss,
  /global-attendance-print-status-scheduled-checkout[\s\S]*color: #3730a3 !important;/,
);
assert.doesNotMatch(attendancePrintCss, /background:|border-color:/);
assert.match(
  attendancePrintCss,
  /global-attendance-print-status-escaped[\s\S]*color: #b91c1c !important;/,
);

assert.equal(ATTENDANCE_STATUS_COLORS.PRESENT.foreground, "#166534");
assert.equal(ATTENDANCE_STATUS_COLORS.CHECKOUT_ON_TIME.foreground, "#1d4ed8");
assert.equal(ATTENDANCE_STATUS_COLORS.SCHEDULED_CHECKOUT.foreground, "#3730a3");
assert.equal(ATTENDANCE_STATUS_COLORS.CHECKOUT_ON_TIME.background, "#dbeafe");
assert.equal(ATTENDANCE_STATUS_COLORS.SCHEDULED_CHECKOUT.background, "#e0e7ff");
assert.notEqual(
  ATTENDANCE_STATUS_COLORS.CHECKOUT_ON_TIME.background,
  ATTENDANCE_STATUS_COLORS.SCHEDULED_CHECKOUT.background,
);

assert.equal(ATTENDANCE_STATUS_COLORS.SCHEDULED_CHECKOUT.border, "#6366f1");
assert.notEqual(
  ATTENDANCE_STATUS_COLORS.SCHEDULED_CHECKOUT.foreground,
  ATTENDANCE_STATUS_COLORS.PRESENT.foreground,
);

console.log("Attendance status semantics and shared color palette verified.");
