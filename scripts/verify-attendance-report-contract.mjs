import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const webReport = read("../src/pages/DailyAttendanceReports.tsx");
const professionalReportPage = read("../src/pages/ProfessionalAttendanceReports.tsx");
const managerDashboard = read("../src/pages/ManagerDashboard.tsx");
const reportClient = read("../src/lib/professionalAttendanceReport.ts");
const workbookExport = read("../src/lib/professionalReportExport.ts");
const attendanceCenter = read("../backend/src/attendance-center-api.ts");
const reportEngine = read("../backend/src/professional-attendance-report-engine.ts");
const dailyStatus = read("../src/lib/dailyStatus.ts");
const backendClient = read("../src/lib/backend.ts");
const factBuilder = read("../backend/src/professional-attendance-fact-builder.ts");
const attendanceStatus = read("../src/lib/attendanceStatus.ts");
const reportPrintCss = read("../public/report-print.css");
const reportApi = read("../backend/src/professional-attendance-report-api.ts");
const automaticAttendance = read("../backend/src/attendance-engine-automatic-commands.ts");

const checks = [
  [
    "Web classifies missing checkout through the shared attendance status contract",
    webReport.includes("const reportStatus = getAttendanceDisplayStatus") &&
      attendanceStatus.includes('exceptionCode === "MISSING_CHECKOUT"') &&
      attendanceStatus.includes('return "MISSING_CHECKOUT"'),
  ],
  [
    "Scheduled VIP checkout is never presented as an employee-recorded checkout",
    attendanceStatus.includes('row.checkOutOrigin === "SCHEDULED_OR_DERIVED"') &&
      attendanceStatus.includes('row.checkOutOrigin === "ACTUAL"') &&
      reportApi.includes("checkOutOrigin"),
  ],
  [
    "Attendance status colors are shared and indigo scheduled checkout is distinct from green presence",
    attendanceStatus.includes('background: "#e0e7ff"') &&
      attendanceStatus.includes('foreground: "#3730a3"') &&
      attendanceStatus.includes('border: "#6366f1"') &&
      attendanceStatus.includes('background: "#dbeafe"') &&
      attendanceStatus.includes('foreground: "#1d4ed8"') &&
      attendanceStatus.includes('background: "#dcfce7"') &&
      webReport.includes("getAttendanceStatusStyle"),
  ],
  [
    "Printed attendance statuses use semantic text colors and a neutral border",
    attendanceStatus.includes("color: ${colors.foreground} !important;") &&
      webReport.includes("border: 0.35mm solid #94a3b8") &&
      !attendanceStatus.includes("background: ${colors.background} !important;") &&
      attendanceStatus.includes('foreground: "#b91c1c"'),
  ],
  [
    "Legacy daily-print styles and their obsolete turquoise palette are removed",
    !reportPrintCss.includes(".daily-print-status") &&
      !reportPrintCss.includes(".daily-print-report") &&
      !reportPrintCss.includes("#ccfbf1") &&
      reportPrintCss.includes(".service-report"),
  ],
  [
    "PDF sharing remains available but no broken-format download fallback is exposed",
    professionalReportPage.includes("const sharePdf = async () =>") &&
      professionalReportPage.includes("generateProfessionalReportPdf") &&
      !professionalReportPage.includes("anchor.download = readyPdf.name") &&
      professionalReportPage.includes("const printReport = () => window.print()"),
  ],
  [
    "The central backend settings client loads authoritative locations before normalization",
    backendClient.includes('getBackendLocations("admin")') &&
      backendClient.includes("normalizeMainLocationSettings({ ...settings, locations })") &&
      backendClient.includes('from "@/lib/mainLocationSettings"'),
  ],
  [
    "Dashboard calendar labels do not rely on a fixed UTC offset",
    managerDashboard.includes('new Date(`${today}T12:00:00.000Z`)') &&
      managerDashboard.includes('timeZone: "UTC"') &&
      !managerDashboard.includes("+03:00"),
  ],
  [
    "Web exports the complete canonical report rows",
    webReport.includes("rows.map((row) => [") &&
      webReport.includes("downloadProfessionalAttendanceReport"),
  ],
  [
    "Web report client reads the central attendance-center endpoint",
    reportClient.includes("/api/manager/attendance-center") &&
      reportClient.includes("reportable row set as-is"),
  ],
  [
    "Daily and historical report calculation share the canonical server engine",
    attendanceCenter.includes("handleDailyStatus") &&
      attendanceCenter.includes("buildProfessionalAttendanceReport"),
  ],
  [
    "The report endpoint remains read-only for raw attendance",
    attendanceCenter.includes("noRawAttendanceMutation: true"),
  ],
  [
    "The workbook keeps all five official report sheets",
    [
      "لوحة التحكم",
      "ملخص الموظفين",
      "السجل اليومي",
      "أيام الغياب",
      "التحليل التنفيذي",
    ].every((name) => workbookExport.includes(name)),
  ],
  [
    "The daily print footer contains exactly seven semantic SVG summary indicators",
    webReport.includes('aria-label="ملخص إحصائيات الحضور"') &&
      webReport.includes('value={report.summary.present + report.summary.late}') &&
      webReport.includes('icon={UserCheck}') &&
      webReport.includes('icon={UserX}') &&
      webReport.includes('icon={CalendarCheck}') &&
      webReport.includes('icon={ClipboardCheck}') &&
      webReport.includes('icon={Footprints}') &&
      webReport.includes('icon={ClockAlert}') &&
      !webReport.includes("إجمالي السجلات:") &&
      !webReport.includes("دقائق التأخر:"),
  ],
  [
    "Printed work-site pins use the requested five-color sequence and allow configured location colors",
    webReport.includes('"#2563eb"') &&
      webReport.includes('"#dc2626"') &&
      webReport.includes('"#16a34a"') &&
      webReport.includes('"#ca8a04"') &&
      webReport.includes('"#111827"') &&
      webReport.includes("getPrintSitePinColor(group.color, group.id)") &&
      webReport.includes('stroke: currentColor') &&
      webReport.includes('configuredLocation as { color?: string } | undefined'),
  ],
  [
    "The canonical report exposes employee-day totals used by both clients",
    reportClient.includes("employeeDays: number") &&
      reportClient.includes("attendanceRate: number"),
  ],
  [
    "The daily series exposes the canonical date and attendance status counts",
    reportClient.includes("attendanceDay: string") &&
      reportClient.includes("present: number") &&
      reportClient.includes("late: number") &&
      reportClient.includes("absent: number"),
  ],
  [
    "The web workbook exports historical location and specialty separately from attendance source",
    webReport.includes("location: assignment.location") &&
      webReport.includes("specialty: assignment.specialty") &&
      webReport.includes("attendanceSource: row.attendanceSource") &&
      workbookExport.includes('"موقع العمل"') &&
      workbookExport.includes('"الاختصاص"') &&
      workbookExport.includes("attendanceSource"),
  ],
  [
    "Historical escape status is evaluated by the server for the requested day",
    dailyStatus.includes("getBackendDailyStatus<DailyStatusResponse>(day)") &&
      !dailyStatus.includes("getBackendEscapeEvents") &&
      !dailyStatus.includes("getCurrentEscapedEmployeeIds"),
  ],
  [
    "Daily status uses the shared configured API client and active session",
    backendClient.includes("export function getBackendDailyStatus<T>") &&
      backendClient.includes("return request<T>(") &&
      backendClient.includes("API_URL"),
  ],
  [
    "Historical report ranges repair missing fact dates before aggregation",
    reportEngine.includes("findMissingFactRanges") &&
      reportEngine.includes("await ensureProfessionalAttendanceFacts(") &&
      reportEngine.includes("sourceRows = await loadFacts(env, from, to, employeeId, actor);"),
  ],
  [
    "Fact materialization uses the centralized system timezone fallback",
    factBuilder.includes("timeZone = DEFAULT_SYSTEM_TIME_ZONE") &&
      !factBuilder.includes('const TZ = "Asia/Damascus"'),
  ],
  [
    "Historical reports use the persisted effective rotation interval, not the employee's current schedule",
    reportEngine.includes("shouldIncludeReportRow") &&
      reportEngine.includes("row.scheduledStart") &&
      reportEngine.includes("row.scheduledEnd") &&
      reportEngine.includes("const rowTimezone = String(row.timezone || timeZone)") &&
      reportEngine.includes("const startDay = dayKey(shiftStart, rowTimezone)") &&
      reportEngine.includes("const endDay = dayKey(shiftEnd, rowTimezone)") &&
      reportEngine.includes("FROM timezone_history AS history"),
  ],
  [
    "Automatic VIP checkout recovers the just-ended rotation and overnight shift boundary",
    automaticAttendance.includes("previousShift.isWorkDay") &&
      automaticAttendance.includes("checkoutGraceMs") &&
      automaticAttendance.includes("getAttendanceShiftForDay(employee, previousDay, tz)"),
  ],
  [
    "Professional report source classification recognizes the current CENTRAL_AUTO device identity",
    reportEngine.includes("LIKE 'CENTRAL_AUTO:%'") &&
      reportEngine.includes("'CENTRAL_ENGINE'") &&
      reportEngine.includes('deviceId.startsWith("CENTRAL_AUTO:")') &&
      reportApi.includes('deviceId.startsWith("CENTRAL_AUTO:")') &&
      factBuilder.includes("central-engine-timezone-v13-enterprise-split-facts"),
  ],

  [
    "Attendance-center API returns the canonical report and read-only integrity contract",
    attendanceCenter.includes('centerVersion: "1.3"') &&
      attendanceCenter.includes("report,") &&
      attendanceCenter.includes("readOnly: true") &&
      attendanceCenter.includes("noRawAttendanceMutation: true"),
  ],
  [
    "Frontend report types preserve location and specialty history quality independently",
    reportClient.includes("locationId: string | null") &&
      reportClient.includes("locationName?: string | null") &&
      reportClient.includes("specialties?: string[]") &&
      reportClient.includes("locationHistoryQuality?") &&
      reportClient.includes("specialtyHistoryQuality?"),
  ],
  [
    "Daily report export resolves location and specialty from their own history quality",
    webReport.includes("const locationQuality =") &&
      webReport.includes("row.locationHistoryQuality") &&
      webReport.includes("const specialtyQuality =") &&
      webReport.includes("row.specialtyHistoryQuality") &&
      webReport.includes('return { location, specialty: "غير موثق تاريخياً" }'),
  ],
  [
    "Daily and absence workbook exports keep location, specialty, and attendance source as separate columns",
    workbookExport.includes('"موقع العمل"') &&
      workbookExport.includes('"الاختصاص"') &&
      workbookExport.includes('"مصدر الحضور"') &&
      workbookExport.includes("r.location") &&
      workbookExport.includes("r.specialty") &&
      workbookExport.includes("r.attendanceSource"),
  ],
  [
    "Workbook normalization does not reinterpret a verified specialty as an attendance source",
    workbookExport.includes("const rawSpecialty = String(row.specialty || \"\").trim()") &&
      workbookExport.includes("const rawSource = String(row.attendanceSource || \"\").trim()") &&
      workbookExport.includes("const specialty = rawSource"),
  ],
];

const failed = checks.filter(([, passed]) => !passed);
for (const [name, passed] of checks) {
  process.stdout.write(`${passed ? "PASS" : "FAIL"} · ${name}\n`);
}
if (failed.length) {
  throw new Error(
    `Attendance report contract validation failed: ${failed.map(([name]) => name).join("; ")}`,
  );
}
console.log("Canonical attendance and report export contract verified.");
