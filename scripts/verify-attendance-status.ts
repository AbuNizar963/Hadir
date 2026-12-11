import assert from "node:assert/strict";
import {
  ATTENDANCE_STATUS_COLORS,
  getAttendanceDisplayStatus,
  getAttendanceStatusForegroundMap,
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
  ATTENDANCE_STATUS_COLORS.SCHEDULED_CHECKOUT.foreground,
);

console.log("Attendance status semantics and shared color palette verified.");
