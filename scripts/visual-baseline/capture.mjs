// Visual baseline capture for the daily attendance report.
// Requires Playwright (not a project dependency): npm i -D playwright && npx playwright install chromium
// Usage: VITE_BASE_PATH=/ VITE_API_URL=http://127.0.0.1:4173 npm run build
//        npx vite preview --port 4173 --strictPort &
//        OUT_DIR=/tmp/baseline node scripts/visual-baseline/capture.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE_URL || "http://127.0.0.1:4173";
const OUT = process.env.OUT_DIR || "visual-baseline-out";
fs.mkdirSync(OUT, { recursive: true });

const DAY = "2026-12-02";
const TZ = "Asia/Damascus";

const employees = [
  { id: "e1", jobNumber: "1001", name: "أحمد خالد", status: "active", scheduleType: "ADMIN", workStartTime: "08:00", workEndTime: "16:00", workDays: [0, 1, 2, 3, 4], gracePeriodMinutes: 10 },
  { id: "e2", jobNumber: "1002", name: "سامر يوسف", status: "active", scheduleType: "ADMIN", workStartTime: "08:00", workEndTime: "16:00", workDays: [0, 1, 2, 3, 4], gracePeriodMinutes: 10 },
  { id: "e3", jobNumber: "1003", name: "ريم حسن", status: "active", scheduleType: "ADMIN", workStartTime: "09:00", workEndTime: "17:00", workDays: [0, 1, 2, 3, 4], gracePeriodMinutes: 15 },
  { id: "e4", jobNumber: "1004", name: "ليلى مراد", status: "active", scheduleType: "ROTATION", rotationDaysOn: 7, rotationDaysOff: 7, rotationStartDate: "2026-11-01", rotationStartTime: "20:00", rotationEndTime: "08:00", rotationDailyAttendanceEnabled: true },
  { id: "e5", jobNumber: "1005", name: "عمر ناصر", status: "active", scheduleType: "ADMIN", workStartTime: "08:00", workEndTime: "16:00", workDays: [0, 1, 2, 3, 4] },
  { id: "e6", jobNumber: "1006", name: "هدى سليم", status: "active", scheduleType: "ADMIN", workStartTime: "08:00", workEndTime: "16:00", workDays: [0, 1, 2, 3, 4] },
].map((e) => ({ pinHash: "x", createdAt: "2025-01-01T00:00:00.000Z", deviceId: null, deviceLabel: null, avatar: null, role: "staff", ...e }));

const mkRow = (overrides) => ({
  attendanceDay: DAY,
  employeeId: "e1",
  employeeName: "أحمد خالد",
  jobNumber: "1001",
  locationId: null,
  status: "PRESENT",
  attendanceSource: "MANUAL_EMPLOYEE",
  scheduleType: "ADMIN",
  scheduledStart: `${DAY}T05:00:00.000Z`,
  scheduledEnd: `${DAY}T13:00:00.000Z`,
  expectedMinutes: 480,
  checkInAt: `${DAY}T04:55:00.000Z`,
  checkOutAt: `${DAY}T13:05:00.000Z`,
  workedMinutes: 490,
  lateMinutes: 0,
  earlyLeaveMinutes: 0,
  overtimeMinutes: 10,
  open: false,
  exceptionCode: null,
  notes: "",
  attendanceEventIds: ["a1"],
  requestIds: [],
  auditIds: [],
  calculationSource: "attendance-center",
  calculationVersion: "v1",
  historicalDataQuality: "COMPLETE",
  timezone: TZ,
  computedAt: `${DAY}T14:00:00.000Z`,
  ...overrides,
});

const rows = [
  mkRow({}),
  mkRow({ employeeId: "e2", employeeName: "سامر يوسف", jobNumber: "1002", status: "LATE", checkInAt: `${DAY}T05:35:00.000Z`, checkOutAt: `${DAY}T13:00:00.000Z`, workedMinutes: 445, lateMinutes: 35, overtimeMinutes: 0 }),
  mkRow({ employeeId: "e3", employeeName: "ريم حسن", jobNumber: "1003", status: "PRESENT", scheduledStart: `${DAY}T06:00:00.000Z`, scheduledEnd: `${DAY}T14:00:00.000Z`, checkInAt: `${DAY}T05:58:00.000Z`, checkOutAt: `${DAY}T14:02:00.000Z`, workedMinutes: 484 }),
  mkRow({ employeeId: "e4", employeeName: "ليلى مراد", jobNumber: "1004", status: "PRESENT", attendanceSource: "AUTOMATIC_VIP", scheduleType: "ROTATION", scheduledStart: `${DAY}T17:00:00.000Z`, scheduledEnd: `${DAY}T05:00:00.000Z`, expectedMinutes: 720, checkInAt: `${DAY}T17:01:00.000Z`, checkOutAt: null, workedMinutes: null, overtimeMinutes: 0, open: true }),
  mkRow({ employeeId: "e5", employeeName: "عمر ناصر", jobNumber: "1005", status: "ABSENT", attendanceSource: "UNKNOWN", checkInAt: null, checkOutAt: null, workedMinutes: 0, overtimeMinutes: 0, attendanceEventIds: [] }),
  mkRow({ employeeId: "e6", employeeName: "هدى سليم", jobNumber: "1006", status: "LEAVE", attendanceSource: "UNKNOWN", checkInAt: null, checkOutAt: null, workedMinutes: 0, overtimeMinutes: 0, attendanceEventIds: [], requestIds: ["r1"] }),
];

const sum = (key) => rows.reduce((t, r) => t + (Number(r[key]) || 0), 0);
const count = (status) => rows.filter((r) => r.status === status).length;

const report = {
  ok: true,
  reportVersion: "baseline",
  generatedAt: `${DAY}T14:05:00.000Z`,
  timezone: TZ,
  from: DAY,
  to: DAY,
  days: 1,
  filters: { employeeId: null },
  summary: {
    employees: rows.length,
    employeeDays: rows.length,
    present: count("PRESENT"),
    late: count("LATE"),
    absent: count("ABSENT"),
    leave: count("LEAVE"),
    permission: 0,
    rest: 0,
    escaped: 0,
    notStarted: 0,
    invalid: 0,
    open: rows.filter((r) => r.open).length,
    workedMinutes: sum("workedMinutes"),
    expectedMinutes: sum("expectedMinutes"),
    workVarianceMinutes: sum("workedMinutes") - sum("expectedMinutes"),
    lateMinutes: sum("lateMinutes"),
    earlyLeaveMinutes: sum("earlyLeaveMinutes"),
    overtimeMinutes: sum("overtimeMinutes"),
    attendanceRate: 66.7,
    punctualityRate: 83.3,
  },
  analytics: {
    dailySeries: [{
      attendanceDay: DAY,
      present: count("PRESENT"),
      late: count("LATE"),
      absent: count("ABSENT"),
      leave: count("LEAVE"),
      permission: 0,
      rest: 0,
      escaped: 0,
      open: rows.filter((r) => r.open).length,
      workedMinutes: sum("workedMinutes"),
      expectedMinutes: sum("expectedMinutes"),
      lateMinutes: sum("lateMinutes"),
      earlyLeaveMinutes: 0,
      overtimeMinutes: sum("overtimeMinutes"),
    }],
    employeeSummaries: rows.map((r) => ({
      employeeId: r.employeeId,
      employeeName: r.employeeName,
      jobNumber: r.jobNumber,
      days: 1,
      present: r.status === "PRESENT" ? 1 : 0,
      late: r.status === "LATE" ? 1 : 0,
      absent: r.status === "ABSENT" ? 1 : 0,
      leave: r.status === "LEAVE" ? 1 : 0,
      permission: 0,
      rest: 0,
      escaped: 0,
      open: r.open ? 1 : 0,
      workedMinutes: r.workedMinutes || 0,
      expectedMinutes: r.expectedMinutes || 0,
      lateMinutes: r.lateMinutes,
      earlyLeaveMinutes: r.earlyLeaveMinutes,
      overtimeMinutes: r.overtimeMinutes,
    })),
    exceptionCounts: {},
    attendanceSourceCounts: { MANUAL_EMPLOYEE: 3, AUTOMATIC_VIP: 1, UNKNOWN: 2 },
    exceptions: [],
  },
  rows,
  dataQuality: { byStatus: {}, complete: true },
  integrity: {
    sourceOfTruth: "raw attendance events",
    rawSource: "attendance",
    noRawAttendanceMutation: true,
    periodScoped: true,
    maxDays: 31,
    drillDownAvailable: true,
    sourceEventIdsIncluded: true,
    requestIdsIncluded: true,
    auditIdsIncluded: true,
    attendanceSourceDerivedFromRawEvents: true,
  },
};

const enterpriseEmployees = employees.map((e) => ({
  id: e.id,
  name: e.name,
  jobNumber: e.jobNumber,
  status: "ACTIVE",
  timezone: TZ,
  scheduleType: e.scheduleType,
}));

const dayStatus = {
  date: DAY,
  timezone: TZ,
  generatedAt: `${DAY}T14:00:00.000Z`,
  counts: { PRESENT: 3, LATE: 1, ABSENT: 1, OPEN_SHIFT: 1, LEAVE: 1 },
  employees: rows.map((r) => ({
    employeeId: r.employeeId,
    employeeName: r.employeeName,
    jobNumber: r.jobNumber,
    status: r.status === "LEAVE" ? "LEAVE" : r.open ? "OPEN_SHIFT" : r.status,
    scheduledStart: r.scheduledStart,
    scheduledEnd: r.scheduledEnd,
    actualStart: r.checkInAt,
    actualEnd: r.checkOutAt,
    minutes: { scheduled: r.expectedMinutes || 0, actual: r.workedMinutes || 0, late: r.lateMinutes, earlyLeave: r.earlyLeaveMinutes, overtime: r.overtimeMinutes },
    exceptions: r.open ? ["MISSING_CHECK_OUT"] : [],
  })),
};

const activity = [
  { eventId: "a1", employeeId: "e1", type: "CHECK_IN", occurredAt: `${DAY}T04:55:00.000Z`, localTime: "06:55", timezone: TZ, source: "MANUAL_EMPLOYEE", deviceId: "web", shiftId: null, voided: false, amended: false },
  { eventId: "a2", employeeId: "e2", type: "CHECK_IN", occurredAt: `${DAY}T05:35:00.000Z`, localTime: "07:35", timezone: TZ, source: "MANUAL_EMPLOYEE", deviceId: "android", shiftId: null, voided: false, amended: false },
  { eventId: "a3", employeeId: "e4", type: "CHECK_IN", occurredAt: `${DAY}T17:01:00.000Z`, localTime: "19:01", timezone: TZ, source: "AUTOMATIC_VIP", deviceId: "gate-1", shiftId: "s1", voided: false, amended: false },
];

const shifts = [{
  shiftId: "s1",
  employeeId: "e4",
  scheduledStart: `${DAY}T17:00:00.000Z`,
  scheduledEnd: "2026-12-03T05:00:00.000Z",
  actualStart: `${DAY}T17:01:00.000Z`,
  actualEnd: null,
  status: "OPEN",
  calendarDays: [DAY, "2026-12-03"],
  workedMinutes: 0,
}];

const hours = rows.map((r) => ({
  attendanceDay: DAY,
  employeeId: r.employeeId,
  shifts: 1,
  minutes: { scheduled: r.expectedMinutes || 0, actual: r.workedMinutes || 0, approved: 0, payable: 0, overtime: r.overtimeMinutes, night: 0 },
}));

const json = (body, status = 200) => ({
  status,
  contentType: "application/json",
  headers: { "access-control-allow-origin": "*" },
  body: JSON.stringify(body),
});

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  locale: "ar",
  timezoneId: TZ,
  serviceWorkers: "block",
});
await context.addInitScript(() => {
  localStorage.setItem("hadir.api.token.admin", "test-token");
  localStorage.setItem("managerAuth", JSON.stringify({
    loginAt: new Date().toISOString(),
    name: "أبو نزار",
    role: "owner",
    jobNumber: "owner",
    accountId: "admin-1",
  }));
});
await context.route("**/api/**", async (route) => {
  const url = new URL(route.request().url());
  const p = url.pathname;
  if (p.endsWith("/api/me")) return route.fulfill(json({ user: { id: "admin-1", username: "owner", name: "أبو نزار", role: "owner", active: true } }));
  if (p.endsWith("/api/employees")) return route.fulfill(json(employees));
  if (p.includes("/api/manager/workforce-controls")) return route.fulfill(json([]));
  if (p.endsWith("/api/settings")) return route.fulfill(json({ workStartTime: "08:00", workEndTime: "16:00", workDays: [0, 1, 2, 3, 4], gracePeriodMinutes: 10 }));
  if (p.endsWith("/api/system/timezone")) return route.fulfill(json({ timezone: TZ }));
  if (p.includes("/api/manager/attendance-center")) return route.fulfill(json({ ok: true, centerVersion: "baseline", timezone: TZ, date: DAY, from: DAY, to: DAY, attendance: {}, report, integrity: { readOnly: true, noRawAttendanceMutation: true, attendanceSource: "raw", historicalReportSource: "snapshot" } }));
  if (p.includes("/api/notifications")) return route.fulfill(json({ ok: true, notifications: [] }));
  if (p.includes("/api/enterprise/employees")) return route.fulfill(json({ employees: enterpriseEmployees }));
  if (p.includes("/api/enterprise/reports/day-status")) return route.fulfill(json(dayStatus));
  if (p.includes("/api/enterprise/reports/activity")) return route.fulfill(json({ events: activity }));
  if (p.includes("/api/enterprise/reports/shifts")) return route.fulfill(json({ shifts }));
  if (p.includes("/api/enterprise/reports/hours")) return route.fulfill(json({ rows: hours }));
  return route.fulfill(json({ ok: true }));
});

const page = await context.newPage();
const reportPageErrors = [];
page.on("pageerror", (error) => {
  reportPageErrors.push(error.message);
  console.error("REPORT PAGE ERROR:", error.message);
});
await page.goto(`${BASE}/manager/reports`, { waitUntil: "networkidle" });
await page.waitForTimeout(2500);
const reportPageText = await page.locator("body").innerText();
if (reportPageErrors.length > 0) {
  throw new Error(`Daily reports page raised runtime errors: ${reportPageErrors.join("; ")}`);
}
if (reportPageText.includes("تعذر عرض هذه الصفحة")) {
  throw new Error("Daily reports page rendered the application error boundary.");
}
if (!reportPageText.trim()) {
  throw new Error("Daily reports page rendered an empty document.");
}
await page.screenshot({ path: path.join(OUT, "daily-report-baseline.png"), fullPage: true });
await page.locator("main").first().screenshot({ path: path.join(OUT, "daily-report-main.png") });
await page.pdf({ path: path.join(OUT, "daily-report-baseline.pdf"), format: "A4", printBackground: true });
fs.writeFileSync(path.join(OUT, "daily-report-baseline.txt"), await page.locator("body").innerText());

// Capture the same report at a narrow mobile viewport without changing report data.
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${BASE}/manager/reports`, { waitUntil: "networkidle" });
await page.waitForTimeout(2500);
await page.screenshot({ path: path.join(OUT, "daily-report-mobile-baseline.png"), fullPage: true });
await page.locator("main").first().screenshot({ path: path.join(OUT, "daily-report-mobile-main.png") });
fs.writeFileSync(path.join(OUT, "daily-report-mobile-baseline.txt"), await page.locator("body").innerText());

await page.setViewportSize({ width: 1440, height: 1000 });
await page.goto(`${BASE}/manager/attendance-ledger`, { waitUntil: "networkidle" });
await page.waitForTimeout(2000);
await page.screenshot({ path: path.join(OUT, "enterprise-ledger.png"), fullPage: true });
fs.writeFileSync(path.join(OUT, "enterprise-ledger.txt"), await page.locator("body").innerText());

await browser.close();
console.log("done");
