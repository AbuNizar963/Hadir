import {
  XLSX,
  autoFitColumns,
  styleExcelTable,
  styleReportWorkbook,
  setExcelRtl,
  type ExcelCell,
} from "@/lib/excelExport";
import { getSettings } from "@/lib/storage";

export type ProfessionalReportMode = "daily" | "monthly" | "annual";
export type ProfessionalReportSummary = {
  employee: {
    name: string;
    jobNumber?: string | number | null;
    specialties?: string[];
  };
  workDays: number;
  present: number;
  absent: number;
  early: number;
  late: number;
  open: number;
  off: number;
  worked: number;
  permissionMinutes?: number;
  hourlyLeaveMinutes?: number;
  approvedExcusedMinutes?: number;
};
export type ProfessionalReportDay = {
  employee: string;
  jobNumber?: string | number | null;
  location?: string;
  specialty?: string;
  attendanceSource?: string;
  date: string;
  day: string;
  status: string;
  checkIn: string;
  checkOut: string;
  worked: string;
  permissionMinutes?: number;
  hourlyLeaveMinutes?: number;
  approvedExcusedMinutes?: number;
  late: number;
  early: number;
  detail: string;
  dataQuality?: string;
};
export type ProfessionalReportChart = { label: string; value: number };
type ExportArgs = {
  mode: ProfessionalReportMode;
  period: string;
  generatedAt: string;
  summaries: ProfessionalReportSummary[];
  dailyRows: ProfessionalReportDay[];
  chartData: ProfessionalReportChart[];
  absenceRows: ProfessionalReportDay[];
  onBlob?: (blob: Blob) => void;
};

const strongBorder = { style: "medium", color: { rgb: "64748B" } };
const darkFill = { fgColor: { rgb: "173F5F" } };
const softFill = { fgColor: { rgb: "EAF2F8" } };
const sourceLabels: Record<string, string> = {
  AUTOMATIC_VIP: "تلقائي VIP",
  AUTOMATIC: "تلقائي",
  MANUAL_OWNER: "إداري",
  MANUAL_EMPLOYEE: "الموظف",
  MIXED: "مختلط",
  UNKNOWN: "غير محدد",
};
const sourceLabelSet = new Set(Object.values(sourceLabels));
function titleStyle(cell: XLSX.CellObject) {
  cell.s = {
    ...(cell.s || {}),
    font: { name: "Arial", sz: 18, bold: true, color: { rgb: "FFFFFF" } },
    fill: darkFill,
    alignment: { horizontal: "center", vertical: "center", readingOrder: 2 },
    border: { bottom: strongBorder },
  };
}
function subtitleStyle(cell: XLSX.CellObject) {
  cell.s = {
    ...(cell.s || {}),
    font: { name: "Arial", sz: 10, bold: true, color: { rgb: "334E68" } },
    fill: softFill,
    alignment: { horizontal: "center", vertical: "center", readingOrder: 2 },
  };
}
function cardStyle(
  cell: XLSX.CellObject,
  tone: "neutral" | "success" | "danger" | "warning",
) {
  const tones = {
    neutral: ["F8FAFC", "243447"],
    success: ["E0F2FE", "075985"],
    danger: ["FDE2E1", "A61B1B"],
    warning: ["FFF0CC", "8A5A00"],
  } as const;
  const [fill, font] = tones[tone];
  cell.s = {
    ...(cell.s || {}),
    font: { name: "Arial", sz: 14, bold: true, color: { rgb: font } },
    fill: { fgColor: { rgb: fill } },
    alignment: {
      horizontal: "center",
      vertical: "center",
      readingOrder: 2,
      wrapText: true,
    },
    border: {
      top: strongBorder,
      bottom: strongBorder,
      left: strongBorder,
      right: strongBorder,
    },
  };
}
function setWidths(ws: XLSX.WorkSheet, widths: number[]) {
  ws["!cols"] = widths.map((wch) => ({ wch }));
}
function finishSheet(ws: XLSX.WorkSheet, freeze = "A4") {
  ws["!freeze"] = freeze as never;
  ws["!rtl"] = true as never;
  ws["!printHeader"] = [1, 3] as never;
  ws["!pageSetup"] = {
    orientation: "landscape",
    fitToWidth: 1,
    fitToHeight: 0,
  } as never;
  ws["!margins"] = {
    left: 0.25,
    right: 0.25,
    top: 0.5,
    bottom: 0.5,
    header: 0.2,
    footer: 0.2,
  } as never;
}
function statusTone(
  value: string,
): "neutral" | "success" | "danger" | "warning" {
  if (value.includes("غياب") || value.includes("غائب") || value.includes("حضور دون تسجيل انصراف")) return "danger";
  if (
    value.includes("تأخر") ||
    value.includes("مبكر") ||
    value.includes("ناقص")
  )
    return "warning";
  if (value.includes("حاضر")) return "success";
  return "neutral";
}
function normalizeDay(row: ProfessionalReportDay) {
  const rawSpecialty = String(row.specialty || "").trim();
  const rawSource = String(row.attendanceSource || "").trim();
  const legacySource = sourceLabelSet.has(rawSpecialty)
    ? rawSpecialty
    : "";
  const source = rawSource
    ? sourceLabels[rawSource] || "غير محدد"
    : legacySource || "غير محدد";
  const specialty = rawSource
    ? rawSpecialty || "غير محدد"
    : legacySource
      ? "غير محدد"
      : rawSpecialty || "غير محدد";

  return {
    ...row,
    location: String(row.location || "").trim() || "غير محدد",
    specialty,
    attendanceSource: source,
  };
}

export function downloadProfessionalAttendanceReport(args: ExportArgs) {
  const {
    mode,
    period,
    generatedAt,
    summaries,
    dailyRows,
    chartData,
    absenceRows,
    onBlob,
  } = args;
  const brandName =
    String(getSettings().brandName || "HADIR").trim() || "HADIR";
  const specialtyOf = (employee: ProfessionalReportSummary["employee"]) =>
    employee.specialties
      ?.map((value) => String(value).trim())
      .find((value) => value && value.toLocaleLowerCase() !== "general") ||
    "غير محدد";
  const total = summaries.reduce(
    (a, s) => ({
      workDays: a.workDays + s.workDays,
      present: a.present + s.present,
      absent: a.absent + s.absent,
      early: a.early + s.early,
      late: a.late + s.late,
      open: a.open + s.open,
      off: a.off + s.off,
      worked: a.worked + s.worked,
      permissionMinutes: a.permissionMinutes + (s.permissionMinutes || 0),
      hourlyLeaveMinutes: a.hourlyLeaveMinutes + (s.hourlyLeaveMinutes || 0),
      approvedExcusedMinutes: a.approvedExcusedMinutes + (s.approvedExcusedMinutes || 0),
    }),
    {
      workDays: 0,
      present: 0,
      absent: 0,
      early: 0,
      late: 0,
      open: 0,
      off: 0,
      worked: 0,
      permissionMinutes: 0,
      hourlyLeaveMinutes: 0,
      approvedExcusedMinutes: 0,
    },
  );
  const attendanceDenominator = total.present + total.late + total.absent;
  const attendanceRate = attendanceDenominator
    ? (total.present + total.late) / attendanceDenominator
    : 0;
  const workbook = XLSX.utils.book_new();
  const normalizedDailyRows = dailyRows.map(normalizeDay);
  const normalizedAbsenceRows = absenceRows.map(normalizeDay);

  const dashboard = XLSX.utils.aoa_to_sheet([
    [brandName],
    [
      "الفترة",
      period,
      "نوع التقرير",
      mode === "daily" ? "يومي" : mode === "monthly" ? "شهري" : "سنوي",
    ],
    ["تاريخ إنشاء التقرير", generatedAt, "عدد الموظفين", summaries.length],
    [],
    ["مؤشرات الأداء الرئيسية", "", "", ""],
    ["نسبة الحضور", attendanceRate, "أيام العمل المسجلة", total.workDays],
    ["حاضر", total.present, "غائب", total.absent],
    ["حضور متأخر", total.late, "انصراف مبكر", total.early],
    ["حضور دون تسجيل انصراف", total.open, "يوم راحة/عطلة", total.off],
    ["استئذان معتمد (دقائق)", total.permissionMinutes, "إجازة ساعية (دقائق)", total.hourlyLeaveMinutes],
    ["إجمالي الدقائق المعفاة", total.approvedExcusedMinutes, "", ""],
    [],
    [
      "ملاحظة تشغيلية",
      "هذا الملف يمثل سجل الحضور اليومي للفترة المحددة، مع فصل أيام الغياب والراحة والعطلات.",
    ],
  ] as ExcelCell[][]);
  dashboard["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 3 } },
    { s: { r: 4, c: 0 }, e: { r: 4, c: 3 } },
    { s: { r: 10, c: 1 }, e: { r: 10, c: 3 } },
    { s: { r: 12, c: 1 }, e: { r: 12, c: 3 } },
  ];
  titleStyle(dashboard.A1);
  subtitleStyle(dashboard.A2);
  subtitleStyle(dashboard.C2);
  subtitleStyle(dashboard.A3);
  subtitleStyle(dashboard.C3);
  ["A6", "D6"].forEach((a) => cardStyle(dashboard[a], "success"));
  ["A7", "C7"].forEach((a) => cardStyle(dashboard[a], "neutral"));
  ["A8", "C8", "A9"].forEach((a) => cardStyle(dashboard[a], "warning"));
  cardStyle(dashboard.C9, "neutral");
  dashboard.B6.z = "0.0%";
  dashboard.A13.s = {
    ...(dashboard.A13.s || {}),
    font: { name: "Arial", sz: 10, bold: true, color: { rgb: "334E68" } },
    fill: softFill,
    alignment: { horizontal: "right", vertical: "center", readingOrder: 2 },
  };
  finishSheet(dashboard, "A5");
  setWidths(dashboard, [24, 28, 24, 28]);

  const summaryHeader: ExcelCell[] = [
    "الموظف",
    "الرقم الوظيفي",
    "نوع العمل",
    "أيام العمل",
    "حاضر",
    "غائب",
    "انصراف مبكر",
    "حضور متأخر",
    "حضور دون تسجيل انصراف",
    "راحة/عطلة",
    "ساعات العمل",
    "دقائق الإذن",
    "دقائق الإجازة الساعية",
    "إجمالي الدقائق المعفاة",
    "نسبة الحضور",
  ];
  const summaryData: ExcelCell[][] = summaries.map((s) => {
    const denominator = s.present + s.late + s.absent;
    const rate = denominator ? (s.present + s.late) / denominator : 0;
    return [
      s.employee.name,
      s.employee.jobNumber ?? "",
      specialtyOf(s.employee),
      s.workDays,
      s.present,
      s.absent,
      s.early,
      s.late,
      s.open,
      s.off,
      `${Math.floor(s.worked / 60)}س ${s.worked % 60}د`,
      s.permissionMinutes || 0,
      s.hourlyLeaveMinutes || 0,
      s.approvedExcusedMinutes || 0,
      rate,
    ];
  });
  const summary = XLSX.utils.aoa_to_sheet([
    [`${brandName} · ملخص حضور الموظفين · ${period}`],
    [],
    summaryHeader,
    ...summaryData,
  ]);
  summary["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: summaryHeader.length - 1 } },
  ];
  autoFitColumns(summary, [summaryHeader, ...summaryData], 12, 30);
  styleExcelTable(
    summary,
    2,
    Math.max(2, summaryData.length + 2),
    0,
    summaryHeader.length - 1,
    2,
    0,
  );
  styleReportWorkbook(summary, 4, 3, summaryData.length + 2);
  for (let r = 3; r < summaryData.length + 3; r += 1) {
    const c = summary[XLSX.utils.encode_cell({ r, c: 14 })];
    if (c) {
      c.z = "0.0%";
      c.s = {
        ...(c.s || {}),
        font: { name: "Arial", sz: 10, bold: true, color: { rgb: "075985" } },
        fill: { fgColor: { rgb: "E0F2FE" } },
      };
    }
  }
  finishSheet(summary, "A3");

  const detailHeader: ExcelCell[] = [
    "الموظف",
    "الرقم الوظيفي",
    "موقع العمل",
    "الاختصاص",
    "مصدر الحضور",
    "التاريخ",
    "اليوم",
    "الحالة",
    "جودة البيانات التاريخية",
    "وقت الحضور",
    "وقت الانصراف",
    "مدة العمل",
    "دقائق الإذن",
    "دقائق الإجازة الساعية",
    "إجمالي الدقائق المعفاة",
    "دقائق التأخر",
    "دقائق الانصراف المبكر",
    "تفصيل اليوم",
  ];
  const detailRows = normalizedDailyRows.map(
    (r) =>
      [
        r.employee,
        r.jobNumber ?? "",
        r.location,
        r.specialty,
        r.attendanceSource,
        r.date,
        r.day,
        r.status,
        r.dataQuality || "غير مصنف",
        r.checkIn,
        r.checkOut,
        r.worked,
        r.permissionMinutes || 0,
        r.hourlyLeaveMinutes || 0,
        r.approvedExcusedMinutes || 0,
        r.late,
        r.early,
        r.detail,
      ] as ExcelCell[],
  );
  const detail = XLSX.utils.aoa_to_sheet([
    [`${brandName} · السجل اليومي للحضور والانصراف · ${period}`],
    [],
    detailHeader,
    ...detailRows,
  ]);
  detail["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: detailHeader.length - 1 } },
  ];
  autoFitColumns(detail, [detailHeader, ...detailRows], 11, 38);
  styleExcelTable(
    detail,
    2,
    Math.max(2, detailRows.length + 2),
    0,
    detailHeader.length - 1,
    2,
    0,
  );
  styleReportWorkbook(detail, 6, 3, detailRows.length + 2);
  for (let r = 3; r < detailRows.length + 3; r += 1) {
    const cell = detail[XLSX.utils.encode_cell({ r, c: 6 })];
    if (cell) cardStyle(cell, statusTone(String(cell.v ?? "")));
  }
  finishSheet(detail, "A3");

  const absenceHeader: ExcelCell[] = [
    "الموظف",
    "الرقم الوظيفي",
    "موقع العمل",
    "الاختصاص",
    "مصدر الحضور",
    "تاريخ الغياب",
    "اليوم",
    "الحالة",
    "سبب/تفصيل",
  ];
  const absenceRowsData = normalizedAbsenceRows.map(
    (r) =>
      [
        r.employee,
        r.jobNumber ?? "",
        r.location,
        r.specialty,
        r.attendanceSource,
        r.date,
        r.day,
        "غياب",
        r.detail,
      ] as ExcelCell[],
  );
  const absence = XLSX.utils.aoa_to_sheet([
    [`${brandName} · سجل أيام الغياب · ${period}`],
    [],
    absenceHeader,
    ...absenceRowsData,
  ]);
  absence["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: absenceHeader.length - 1 } },
  ];
  autoFitColumns(absence, [absenceHeader, ...absenceRowsData], 12, 42);
  styleExcelTable(
    absence,
    2,
    Math.max(2, absenceRowsData.length + 2),
    0,
    absenceHeader.length - 1,
    2,
    0,
  );
  styleReportWorkbook(absence, 6, 3, absenceRowsData.length + 2);
  finishSheet(absence, "A3");

  const totalStatus = chartData.reduce((sum, x) => sum + x.value, 0);
  const maxStatus = Math.max(1, ...chartData.map((v) => v.value));
  const analysisRows = chartData.map(
    (x) =>
      [
        x.label,
        x.value,
        totalStatus ? x.value / totalStatus : 0,
        "█".repeat(Math.min(45, Math.round((x.value / maxStatus) * 45))),
      ] as ExcelCell[],
  );
  const analysis = XLSX.utils.aoa_to_sheet([
    [`${brandName} · التحليل التنفيذي للحضور · ${period}`],
    [],
    ["الحالة", "العدد", "النسبة", "المؤشر"],
    ...analysisRows,
  ]);
  analysis["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 3 } }];
  autoFitColumns(
    analysis,
    [["الحالة", "العدد", "النسبة", "المؤشر"], ...analysisRows],
    14,
    45,
  );
  styleExcelTable(analysis, 2, analysisRows.length + 2, 0, 3, 2, 0);
  styleReportWorkbook(analysis, undefined, 3, analysisRows.length + 2);
  for (let r = 3; r < analysisRows.length + 3; r += 1) {
    const c = analysis[XLSX.utils.encode_cell({ r, c: 2 })];
    if (c) c.z = "0.0%";
  }
  finishSheet(analysis, "A3");

  XLSX.utils.book_append_sheet(workbook, dashboard, "لوحة التحكم");
  XLSX.utils.book_append_sheet(workbook, summary, "ملخص الموظفين");
  XLSX.utils.book_append_sheet(workbook, detail, "السجل اليومي");
  XLSX.utils.book_append_sheet(workbook, absence, "أيام الغياب");
  XLSX.utils.book_append_sheet(workbook, analysis, "التحليل التنفيذي");
  [dashboard, summary, detail, absence, analysis].forEach((ws) =>
    setExcelRtl(workbook, ws),
  );
  const blob = new Blob(
    [
      XLSX.write(workbook, {
        bookType: "xlsx",
        type: "array",
        compression: true,
      }),
    ],
    {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    },
  );
  onBlob?.(blob);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Hadir-${mode}-${period}-professional-attendance.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
