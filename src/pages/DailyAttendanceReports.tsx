import { useEffect, useMemo, useRef, useState } from "react";
import ManagerLayout from "@/components/layout/ManagerLayout";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getEmployees, getSettings, getManagerSession } from "@/lib/storage";
import {
  getBackendDailyRoster,
  getBackendEmployees,
  getBackendSettings,
} from "@/lib/backend";
import {
  getProfessionalAttendanceReport,
  getProfessionalAttendanceDrilldown,
  type ProfessionalAttendanceDrilldown,
  type ProfessionalAttendanceRow,
  type ProfessionalAttendanceReport,
} from "@/lib/professionalAttendanceReport";
import { downloadProfessionalAttendanceReport } from "@/lib/professionalReportExport";
import { generateProfessionalReportPdf } from "@/lib/professionalPdf";
import { downloadCSV } from "@/lib/csv";
import {
  BarChart3,
  CalendarDays,
  Clock3,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  RefreshCw,
  TriangleAlert,
  Users,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  ResponsiveContainer,
  ComposedChart,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  BarChart,
  Bar,
  Line,
  Cell,
  LabelList,
  Legend,
} from "recharts";
import type { Employee } from "@/types";

import { getSystemTimeZone } from "@/lib/systemTimezone";
const labels: Record<string, string> = {
  PRESENT: "حضر في الموعد",
  CHECKOUT_ON_TIME: "انصرف في الموعد",
  LATE: "حضر بعد الموعد",
  EARLY_LEAVE: "انصرف قبل الموعد",
  ABSENT: "غائب",
  LEAVE: "في إجازة",
  PERMISSION: "مأذون له",
  REST: "يوم راحة",
  ESCAPED: "هارب",
  NOT_STARTED: "لم يحن موعد دوامه",
  HOLIDAY: "عطلة رسمية",
  INVALID: "خلل في جدول الدوام",
  MISSING_CHECKOUT: "انصراف غير مسجل",
};

const reportStatus = (
  row: Pick<
    ProfessionalAttendanceRow,
    "status" | "exceptionCode" | "checkOutAt" | "earlyLeaveMinutes" | "overtimeMinutes"
  >,
) => {
  const baseStatus = row.exceptionCode === "MISSING_CHECKOUT" ? "MISSING_CHECKOUT" : row.status;
  if (baseStatus === "MISSING_CHECKOUT") return "MISSING_CHECKOUT";
  if (row.exceptionCode === "EARLY_LEAVE" || row.earlyLeaveMinutes > 0)
    return "EARLY_LEAVE";
  if (Boolean(row.checkOutAt) && row.overtimeMinutes <= 0)
    return "CHECKOUT_ON_TIME";
  return baseStatus;
};

const statusBadgeClasses: Record<string, string> = {
  PRESENT:
    "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200",
  CHECKOUT_ON_TIME:
    "bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-200",
  ABSENT: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-200",
  LATE: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  EARLY_LEAVE:
    "bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-200",
  PERMISSION: "bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-200",
  LEAVE: "bg-blue-700 text-white dark:bg-blue-800",
  ESCAPED: "bg-red-900 text-white dark:bg-red-950",
  REST: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
  NOT_STARTED:
    "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  HOLIDAY:
    "bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-200",
  INVALID: "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200",
  MISSING_CHECKOUT:
    "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-200",
};

const chartStatusColors: Record<string, string> = {
  PRESENT: "hsl(var(--chart-present))",
  CHECKOUT_ON_TIME: "hsl(var(--chart-checkout-on-time))",
  LATE: "hsl(var(--chart-late))",
  EARLY_LEAVE: "hsl(var(--chart-early-leave))",
  MISSING_CHECKOUT: "hsl(var(--chart-missing-checkout))",
  ABSENT: "hsl(var(--chart-absent))",
  LEAVE: "hsl(var(--chart-leave))",
  PERMISSION: "hsl(var(--chart-permission))",
  REST: "hsl(var(--chart-rest))",
  ESCAPED: "hsl(var(--chart-escaped))",
  NOT_STARTED: "hsl(var(--chart-not-started))",
  INVALID: "hsl(var(--chart-invalid))",
  HOLIDAY: "hsl(var(--chart-holiday))",
};

const exceptionLabels: Record<string, string> = {
  MISSING_CHECKOUT: "انصراف غير مسجل",
  CHECKOUT_WITHOUT_CHECKIN: "انصراف دون حضور",
  ABSENT_NO_APPROVED_REASON: "لم يسجل حضورًا ولم يوجد عذر معتمد",
  LATE_ARRIVAL: "حضور بعد الموعد",
  EARLY_LEAVE: "انصراف مبكر",
  OVERTIME: "عمل إضافي",
};

const exceptionChartColors: Record<string, string> = {
  MISSING_CHECKOUT: "hsl(var(--chart-absent))",
  CHECKOUT_WITHOUT_CHECKIN: "hsl(var(--chart-violet))",
  ABSENT_NO_APPROVED_REASON: "hsl(var(--chart-absent))",
  LATE_ARRIVAL: "hsl(var(--chart-late))",
  EARLY_LEAVE: "hsl(var(--chart-orange))",
  OVERTIME: "hsl(var(--chart-sky))",
};

const getExceptionLabel = (
  code: string | null | undefined,
  status?: string | null,
) =>
  status === "ESCAPED"
    ? "هارب"
    : code
      ? exceptionLabels[code] || code
      : "—";

const dailyPrintStatusNotes: Record<ProfessionalAttendanceRow["status"], string> = {
  PRESENT: "حالة الحضور ضمن الموعد المحدد.",
  LATE: "تم تسجيل الحضور بعد الموعد المحدد.",
  ABSENT: "لم يُسجّل حضور خلال يوم العمل المحدد.",
  LEAVE: "إجازة معتمدة تغطي فترة التقرير.",
  PERMISSION: "استئذان معتمد يغطي فترة الدوام.",
  REST: "هذا اليوم راحة مجدولة للموظف.",
  ESCAPED: "سُجّلت حالة انصراف تحتاج إلى مراجعة الإدارة.",
  NOT_STARTED: "لم يحن وقت بدء الدوام بعد.",
  INVALID: "توجد مشكلة في جدول الدوام؛ يُرجى مراجعة إعداداته.",
  HOLIDAY: "عطلة رسمية حسب التقويم المعتمد.",
};

const isPlaceholderNote = (value: string) =>
  !value.trim() || /^[\s\-‐‑‒–—―−﹣－]+$/u.test(value.trim());

const durationLabel = (totalMinutes: number) => {
  const minutes = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  const hourLabel = (value: number) =>
    value === 1
      ? "ساعة"
      : value === 2
        ? "ساعتين"
        : value <= 10
          ? `${value} ساعات`
          : `${value} ساعة`;
  const minuteLabel = (value: number) =>
    value === 1
      ? "دقيقة"
      : value === 2
        ? "دقيقتين"
        : value <= 10
          ? `${value} دقائق`
          : `${value} دقيقة`;
  return [
    hours ? hourLabel(hours) : "",
    remainingMinutes ? minuteLabel(remainingMinutes) : "",
  ]
    .filter(Boolean)
    .join(" و");
};

const dailyPrintNote = (row: ProfessionalAttendanceRow) => {
  if (row.status === "ESCAPED") return dailyPrintStatusNotes.ESCAPED;

  const note = String(row.notes ?? "").trim();
  if (!isPlaceholderNote(note)) return note;

  if (row.exceptionCode === "CHECKOUT_WITHOUT_CHECKIN")
    return "سُجّل الانصراف دون وجود تسجيل حضور لهذا اليوم.";
  if (row.exceptionCode === "MISSING_CHECKOUT")
    return "سُجّل الحضور ولم يُسجّل الانصراف.";
  if (row.exceptionCode === "ABSENT_NO_APPROVED_REASON")
    return "لم يُسجّل حضور ولا يظهر عذر معتمد لهذا اليوم.";
  if (row.exceptionCode === "LATE_ARRIVAL" || row.status === "LATE")
    return row.lateMinutes > 0
      ? `تجاوز وقت بداية الدوام بـ ${durationLabel(row.lateMinutes)}.`
      : dailyPrintStatusNotes.LATE;
  if (row.exceptionCode === "EARLY_LEAVE" || row.earlyLeaveMinutes > 0)
    return row.earlyLeaveMinutes > 0
      ? `انصرف قبل نهاية الدوام بـ ${durationLabel(row.earlyLeaveMinutes)}.`
      : "سُجّل انصراف مبكر عن نهاية الدوام.";
  if (row.exceptionCode === "OVERTIME" || row.overtimeMinutes > 0)
    return row.overtimeMinutes > 0
      ? `استمر العمل بعد نهاية الدوام بـ ${durationLabel(row.overtimeMinutes)}.`
      : "سُجّل عمل إضافي بعد نهاية الدوام.";

  return dailyPrintStatusNotes[row.status] || "لا توجد ملاحظات إضافية لهذا اليوم.";
};

const fmt = (minutes: number) =>
  `${Math.floor(Math.max(0, minutes) / 60)}س ${Math.round(Math.max(0, minutes) % 60)}د`;

const chartTooltipStyle = {
  backgroundColor: "hsl(var(--popover))",
  borderColor: "hsl(var(--border))",
  borderRadius: 12,
  color: "hsl(var(--popover-foreground))",
  boxShadow: "0 8px 24px hsl(var(--foreground) / 0.16)",
};

const chartTooltipLabelStyle = {
  color: "hsl(var(--popover-foreground))",
  fontWeight: 700,
};

const damascusToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: getSystemTimeZone() }).format(
    new Date(),
  );

const formatChartDate = (value: string) => {
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return value;

  return new Intl.DateTimeFormat("ar", {
    timeZone: getSystemTimeZone(),
    day: "numeric",
    month: "short",
  }).format(date);
};

const formatDateTime = (value: unknown) =>
  value
    ? new Date(String(value)).toLocaleString("ar", {
        timeZone: getSystemTimeZone(),
        dateStyle: "medium",
        timeStyle: "medium",
      })
    : "—";

function Kpi({
  title,
  value,
  detail,
  icon: Icon,
}: {
  title: string;
  value: string | number;
  detail: string;
  icon: typeof Users;
}) {
  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-sm text-muted-foreground">{title}</div>
            <div className="mt-2 text-2xl font-black">{value}</div>
            <div className="mt-1 text-xs text-muted-foreground">{detail}</div>
          </div>
          <div className="rounded-xl bg-primary/10 p-3 text-primary">
            <Icon className="h-5 w-5" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default function DailyAttendanceReports() {
  const today = damascusToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [employeeId, setEmployeeId] = useState("");
  const [employees, setEmployees] = useState<Employee[]>(getEmployees());
  const [report, setReport] = useState<ProfessionalAttendanceReport | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<
    "overview" | "daily" | "employees" | "exceptions"
  >("overview");
  const [detail, setDetail] = useState<ProfessionalAttendanceDrilldown | null>(
    null,
  );
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const detailRequestIdRef = useRef(0);
  const detailReturnFocusRef = useRef<HTMLElement | null>(null);
  const detailScrollYRef = useRef(0);
  const [printGeneratedAt, setPrintGeneratedAt] = useState(() =>
    new Date().toISOString(),
  );
  const [reportSettings, setReportSettings] = useState(() => getSettings());

  const load = async () => {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(to) ||
      from > to
    ) {
      setError("حدد فترة زمنية صحيحة.");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const nextReport = await getProfessionalAttendanceReport(
        from,
        to,
        employeeId || undefined,
      );
      setReport(nextReport);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر تحميل التقرير");
    } finally {
      setLoading(false);
    }
  };

  const openDetail = async (
    attendanceDay: string,
    id: string,
    trigger?: HTMLElement,
  ) => {
    const requestId = ++detailRequestIdRef.current;
    if (trigger) {
      detailReturnFocusRef.current = trigger;
      detailScrollYRef.current = window.scrollY;
    }
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);

    try {
      const result = await getProfessionalAttendanceDrilldown(
        attendanceDay,
        id,
      );
      if (requestId === detailRequestIdRef.current) setDetail(result);
    } catch (cause) {
      if (requestId === detailRequestIdRef.current) {
        setDetailError(
          cause instanceof Error ? cause.message : "تعذر تحميل التفصيل",
        );
      }
    } finally {
      if (requestId === detailRequestIdRef.current) setDetailLoading(false);
    }
  };

  const closeDetail = () => {
    detailRequestIdRef.current += 1;
    setDetail(null);
    setDetailLoading(false);
    setDetailError(null);
  };

  useEffect(() => {
    let alive = true;

    getBackendEmployees()
      .then((rows) => {
        if (alive && Array.isArray(rows)) setEmployees(rows);
      })
      .catch(() => undefined);

    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    let alive = true;
    getBackendSettings()
      .then((remote) => {
        if (alive && remote)
          setReportSettings((current) => ({ ...current, ...remote }));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    void load();
    // load intentionally captures the selected report range.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const daily = useMemo(
    () => report?.analytics.dailySeries || [],
    [report?.analytics.dailySeries],
  );
  const rows = useMemo(() => report?.rows || [], [report?.rows]);
  const employeeSummary = useMemo(
    () => report?.analytics.employeeSummaries || [],
    [report?.analytics.employeeSummaries],
  );
  const exceptions = report?.analytics.exceptions || [];
  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const row of rows) {
      const status = reportStatus(row);
      counts[status] = (counts[status] || 0) + 1;
    }
    return counts;
  }, [rows]);

  const printOfficialRoster = async () => {
    const month = window.prompt(
      "أدخل الشهر بصيغة YYYY-MM لطباعة جدول المناوبين:",
      from.slice(0, 7),
    )?.trim();
    if (!month || !/^\d{4}-\d{2}$/.test(month)) return;
    const specialty =
      window.prompt("الاختصاص (اختياري؛ اتركه فارغاً لجميع الاختصاصات):", "")?.trim() || "";
    const popup = window.open("", "_blank", "noopener,noreferrer,width=900,height=1000");
    if (!popup) {
      window.alert("اسمح بفتح النوافذ المنبثقة لطباعة الجدول.");
      return;
    }
    try {
      const roster = await getBackendDailyRoster(month, specialty);
      const assignments = roster.assignments || [];
      const settings = getSettings() as unknown as Record<string, unknown>;
      const logoUrl = String(settings.logoUrl || settings.brandLogo || "");
      const watermarkText = String(settings.watermarkText || settings.brandName || "حاضر");
      const year = Number(month.slice(0, 4));
      const monthNumber = Number(month.slice(5, 7));
      const daysInMonth = new Date(year, monthNumber, 0).getDate();
      const esc = (value: unknown) =>
        String(value ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      const department = String(settings.departmentName || "قسم المناوبات");
      const reference = String(settings.rosterReference || "بـــــلا");
      const headOfDepartment = String.fromCharCode(
        ...new Uint16Array([1585, 1574, 1610, 1587, 32, 1575, 1604, 1602, 1587, 1605]),
      );
      const signature = String(settings.rosterSignature || headOfDepartment);
      const pages = Array.from({ length: daysInMonth }, (_, index) => {
        const date = `${year}-${String(monthNumber).padStart(2, "0")}-${String(index + 1).padStart(2, "0")}`;
        const rows = assignments.filter((item) => item.rosterDate === date);
        return `<section class="page"><div class="watermark" aria-hidden="true"><div class="watermark-text">${Array(7).fill(`<span>${esc(watermarkText)}</span>`).join("")}</div>${logoUrl ? `<img src="${esc(logoUrl)}" alt="">` : ""}</div><header class="letterhead"><div class="head-grid"><div class="head-side ar"><div>الجمهورية العربية السورية</div><div>وزارة الداخلية</div><div>${esc(department)}</div></div>${logoUrl ? `<img class="header-logo" src="${esc(logoUrl)}" alt="الشعار الرسمي">` : `<div class="header-logo-placeholder"></div>`}<div class="head-side en"><div>Syrian Arab Republic</div><div>Ministry of Interior</div><div>${esc(department)}</div></div></div><div class="stars-divider"><span></span><b>★ ★ ★</b><span></span></div><div class="meta"><span>الرقم: ${esc(reference)}</span><span>التاريخ: ${date}</span></div><h1>جدول بأسماء المناوبين في ${esc(department)}</h1></header><table><thead><tr><th>الاسم الثلاثي</th><th>الصفة</th><th>رقم الهاتف</th><th>ملاحظات</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${esc(row.employeeName || "—")}</td><td>${esc(row.position || "مناوب")}</td><td>${esc(row.phone || "—")}</td><td>${esc(row.notes || "—")}</td></tr>`).join("") || `<tr><td colspan="4">لا يوجد مناوبون مسجلون لهذا اليوم.</td></tr>`}</tbody></table><footer><strong>${esc(headOfDepartment)}</strong><br><br>${esc(signature)}</footer></section>`;
      }).join("");
      popup.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>جدول المناوبين ${month}</title><style>@page{size:A4 portrait;margin:0}*{box-sizing:border-box}body{margin:0;background:#eef2f7;color:#111827;font-family:Cairo,Arial,sans-serif}.page{position:relative;overflow:hidden;width:210mm;height:297mm;padding:13mm 14mm;display:flex;flex-direction:column;background:#fff;page-break-after:always;break-after:page}.page:last-child{page-break-after:auto}.watermark{position:absolute;inset:0;z-index:0;pointer-events:none;display:flex;align-items:center;justify-content:center;opacity:.075}.watermark img{width:105mm;height:105mm;object-fit:contain;filter:grayscale(1)}.watermark-text{position:absolute;inset:15mm;display:flex;align-content:space-around;justify-content:space-around;flex-wrap:wrap;gap:24mm 18mm;transform:rotate(-28deg);font-size:11px;color:#64748b;opacity:.7}.watermark-text span{white-space:nowrap}.letterhead,table,footer{position:relative;z-index:1}.head-grid{display:grid;grid-template-columns:1fr 28mm 1fr;align-items:center;gap:6mm;font-size:11px;font-weight:800}.head-side{line-height:1.65}.head-side.ar{text-align:right}.head-side.en{text-align:left;direction:ltr}.header-logo{width:26mm;height:26mm;object-fit:contain;margin:auto}.header-logo-placeholder{width:26mm;height:26mm}.stars-divider{display:flex;align-items:center;gap:4mm;margin:3mm 0 2mm}.stars-divider span{height:1px;flex:1;background:linear-gradient(90deg,#111827 0 50%,#16824a 50%)}.stars-divider b{color:#b91c2b;letter-spacing:1mm;font-size:12px;white-space:nowrap}.meta{display:flex;justify-content:space-between;font-size:11px;font-weight:700}.page h1{text-align:center;font-size:17px;margin:8mm 0 6mm}.page table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px}.page th,.page td{border:1px solid #334155;padding:4mm 3mm;text-align:center;vertical-align:middle;overflow-wrap:anywhere}.page th{background:#e2e8f0;font-weight:900}.page footer{margin-top:auto;text-align:left;font-size:13px;font-weight:800}@media print{body{background:#fff}.page{margin:0}}</style></head><body>${pages}</body></html>`);
      popup.document.close();
      popup.focus();
      window.setTimeout(() => popup.print(), 300);
    } catch (cause) {
      popup.close();
      window.alert(cause instanceof Error ? cause.message : "تعذر تجهيز جدول المناوبين.");
    }
  };

  const statusData = useMemo(
    () =>
      Object.entries(statusCounts)
        .filter(([, value]) => value > 0)
        .map(([status, value]) => ({
          name: labels[status] || status,
          value,
          color: chartStatusColors[status] || "hsl(var(--chart-invalid))",
        })),
    [statusCounts],
  );

  const attendanceTrend = useMemo(() => {
    const byDay = new Map<string, { checkoutOnTime: number; earlyLeave: number }>();
    for (const row of rows) {
      const current = byDay.get(row.attendanceDay) || {
        checkoutOnTime: 0,
        earlyLeave: 0,
      };
      const status = reportStatus(row);
      if (status === "CHECKOUT_ON_TIME") current.checkoutOnTime += 1;
      if (status === "EARLY_LEAVE") current.earlyLeave += 1;
      byDay.set(row.attendanceDay, current);
    }

    return daily.map((day) => {
        const derived = byDay.get(day.attendanceDay) || {
          checkoutOnTime: 0,
          earlyLeave: 0,
        };
        const scheduled = day.present + day.late + day.absent;
        const attended = day.present + day.late;
        return {
          ...day,
          ...derived,
          attendanceRate: scheduled ? (attended / scheduled) * 100 : 0,
          punctualityRate: attended ? (day.present / attended) * 100 : 0,
        };
      });
  }, [daily, rows]);

  const statusChartData = useMemo(() => {
    const total = statusData.reduce((sum, item) => sum + item.value, 0);
    return [...statusData]
      .sort((a, b) => b.value - a.value)
      .map((item) => {
        const percentage = total ? (item.value / total) * 100 : 0;
        return {
          ...item,
          percentage,
        };
      });
  }, [statusData]);

  const exceptionChartData = useMemo(
    () =>
      Object.entries(report?.analytics.exceptionCounts || {})
        .map(([code, value]) => ({
          code,
          name: exceptionLabels[code] || code,
          value,
          color: exceptionChartColors[code] || "hsl(var(--muted-foreground))",
        }))
        .sort((a, b) => b.value - a.value),
    [report?.analytics.exceptionCounts],
  );

  const rankedEmployees = useMemo(
    () =>
      [...employeeSummary].sort(
        (a, b) =>
          b.absent * 1000 +
          b.lateMinutes +
          b.overtimeMinutes -
          (a.absent * 1000 + a.lateMinutes + a.overtimeMinutes),
      ),
    [employeeSummary],
  );

  const exportExcel = () => {
    if (!report) return;

    downloadProfessionalAttendanceReport({
      mode:
        report.days === 1 ? "daily" : report.days <= 31 ? "monthly" : "annual",
      period: `${report.from} → ${report.to}`,
      generatedAt: report.generatedAt,
      summaries: employeeSummary.map((item) => ({
        employee: { name: item.employeeName, jobNumber: item.jobNumber },
        workDays: item.days,
        present: item.present,
        absent: item.absent,
        early: item.earlyLeaveMinutes,
        late: item.late,
        open: item.open,
        off: item.rest,
        worked: item.workedMinutes,
      })),
      dailyRows: rows.map((row) => ({
        employee: row.employeeName,
        jobNumber: row.jobNumber,
        specialty: row.attendanceSource,
        date: row.attendanceDay,
        day: row.attendanceDay,
        status: labels[reportStatus(row)] || reportStatus(row),
        checkIn: row.checkInAt || "—",
        checkOut: row.checkOutAt || "—",
        worked: fmt(row.workedMinutes || 0),
        late: row.lateMinutes,
        early: row.earlyLeaveMinutes,
        detail: row.notes || getExceptionLabel(row.exceptionCode, row.status),
      })),
      chartData: statusData.map(({ name, value }) => ({ label: name, value })),
      absenceRows: rows
        .filter((row) => row.status === "ABSENT")
        .map((row) => ({
          employee: row.employeeName,
          jobNumber: row.jobNumber,
          specialty: row.attendanceSource,
          date: row.attendanceDay,
          day: row.attendanceDay,
          status: "غائب",
          checkIn: "—",
          checkOut: "—",
          worked: "—",
          late: 0,
          early: 0,
          detail: getExceptionLabel(row.exceptionCode, row.status),
        })),
    });
  };

  const printDailyReport = () => {
    if (!report || report.days !== 1) {
      window.print();
      return;
    }
    setPrintGeneratedAt(new Date().toISOString());
    window.requestAnimationFrame(() => window.print());
  };

  const exportDailyPdf = async () => {
    if (!report || report.days !== 1) return;
    const printRoot = document.querySelector<HTMLElement>(
      ".global-attendance-print",
    );
    if (!printRoot) {
      setError("تعذر العثور على قالب التقرير اليومي لتصدير PDF.");
      return;
    }
    setPdfLoading(true);
    setError(null);
    try {
      const printStyle = Array.from(document.querySelectorAll("style")).find(
        (style) => style.textContent?.includes(".global-attendance-print"),
      );
      const css = `${printStyle?.textContent || ""}
        .global-attendance-print { display:block !important; visibility:visible !important; }
        .global-attendance-print * { visibility:visible !important; }
        .global-attendance-print-status { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
      `;
      const filename = `HADIR-التقرير-اليومي-${report.from}.pdf`;
      const blob = await generateProfessionalReportPdf(
        printRoot.outerHTML,
        css,
        filename,
      );
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر تصدير التقرير PDF.");
    } finally {
      setPdfLoading(false);
    }
  };

  const exportCsv = () => {
    if (!report) return;

    downloadCSV(
      `HADIR-attendance-${report.from}-${report.to}.csv`,
      [
        "التاريخ",
        "الموظف",
        "الرقم الوظيفي",
        "الحالة",
        "الحضور",
        "الانصراف",
        "العمل",
        "التأخر",
        "الانصراف المبكر",
        "الإضافي",
        "الملاحظات",
      ],
      rows.map((row) => [
        row.attendanceDay,
        row.employeeName,
        row.jobNumber || "",
        labels[reportStatus(row)] || reportStatus(row),
        row.checkInAt || "",
        row.checkOutAt || "",
        fmt(row.workedMinutes || 0),
        row.lateMinutes,
        row.earlyLeaveMinutes,
        row.overtimeMinutes,
        row.notes || getExceptionLabel(row.exceptionCode, row.status),
      ]),
    );
  };

  return (
    <ManagerLayout
      title="التقارير"
      subtitle="نظام التقارير العالمي · الحضور والموارد البشرية"
      actions={
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={!report} onClick={exportExcel}>
            <FileSpreadsheet className="ml-2 h-4 w-4" />
            Excel
          </Button>
          <Button variant="outline" disabled={!report} onClick={exportCsv}>
            <Download className="ml-2 h-4 w-4" />
            CSV
          </Button>
          <Button disabled={!report || pdfLoading} onClick={printDailyReport}>
            <Printer className="ml-2 h-4 w-4" />
            طباعة
          </Button>
          <Button
            variant="outline"
            disabled={!report || report.days !== 1 || pdfLoading}
            onClick={() => void exportDailyPdf()}
          >
            <FileText className="ml-2 h-4 w-4" />
            {pdfLoading ? "جاري إنشاء PDF…" : "تصدير PDF"}
          </Button>
        </div>
      }
    >
      <div dir="rtl" className="space-y-5 pb-10">
        <style>{`
      .global-attendance-print { display: none; }
      @page { size: A4 portrait; margin: 8mm 7mm; }
      @media print {
        html, body, #root { margin: 0 !important; padding: 0 !important; min-height: 0 !important; height: auto !important; }
        body * { visibility: hidden !important; }
        .manager-topbar, .manager-page-header, .manager-shell > .manager-topbar, .manager-shell > .manager-page-header { display: none !important; }
        .manager-shell, .manager-content { min-height: 0 !important; height: auto !important; max-width: none !important; width: 100% !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; }
        .global-attendance-print, .global-attendance-print * { visibility: visible !important; }
        .manager-content > *:has(.global-attendance-print) { display: block !important; min-height: 0 !important; height: auto !important; margin: 0 !important; padding: 0 !important; }
        .manager-content > *:has(.global-attendance-print) > *:not(.global-attendance-print):not(style) { display: none !important; }
        .global-attendance-print { display: block !important; position: static !important; inset: auto !important; width: 100% !important; max-width: 100% !important; min-height: 0 !important; box-sizing: border-box !important; background: #fff !important; color: #000 !important; padding: 0 !important; margin: 0 !important; }
        .global-attendance-print-header { text-align: center; margin: 0 0 7mm; break-inside: avoid; page-break-inside: avoid; }
        .global-attendance-print-header { position: relative; min-height: 30mm; }
        .global-attendance-print-qr { position: absolute; top: 0; left: 0; width: 30mm; height: 30mm; display: flex; align-items: flex-start; justify-content: flex-start; }
        .global-attendance-print-qr svg { display: block; width: 30mm !important; height: 30mm !important; }
        .global-attendance-print-logo { display: block; width: 31mm !important; height: 31mm !important; max-width: 31mm !important; max-height: 31mm !important; object-fit: contain !important; margin: 0 auto 2mm; }
        .global-attendance-print-company { font-size: 18pt; font-weight: 900; margin-bottom: 2mm; }
        .global-attendance-print-title { font-size: 13pt; font-weight: 900; padding-bottom: 4mm; border-bottom: 0.5mm solid #111; }
        .global-attendance-print-table { width: 100% !important; max-width: 100% !important; box-sizing: border-box !important; border-collapse: separate !important; border-spacing: 0 !important; table-layout: auto !important; font-size: 8pt; border: 0.8mm solid #111 !important; border-radius: 2mm !important; overflow: hidden !important; }
        .global-attendance-print-table th, .global-attendance-print-table td { border: 0 !important; border-left: 0.25mm solid #111 !important; border-bottom: 0.25mm solid #111 !important; padding: 1.2mm 1mm; text-align: center !important; vertical-align: middle; overflow-wrap: anywhere; word-break: normal; box-sizing: border-box; }
        .global-attendance-print-table th:nth-child(1), .global-attendance-print-table td:nth-child(1), .global-attendance-print-table th:nth-child(5), .global-attendance-print-table td:nth-child(5), .global-attendance-print-table th:nth-child(6), .global-attendance-print-table td:nth-child(6) { width: 1%; white-space: nowrap; }
        .global-attendance-print-table th:nth-child(4), .global-attendance-print-table td:nth-child(4) { width: 1%; white-space: nowrap; }
        .global-attendance-print-table th:nth-child(7), .global-attendance-print-table td:nth-child(7) { width: 35%; }
        .global-attendance-print-table th:last-child, .global-attendance-print-table td:last-child { border-left: 0 !important; }
        .global-attendance-print-table thead tr:first-child th { border-top: 0 !important; }
        .global-attendance-print-table tbody tr:last-child td { border-bottom: 0 !important; }
        .global-attendance-print-table th:first-child, .global-attendance-print-table td:first-child { border-right: 0.25mm solid #111 !important; }
        .global-attendance-print-table th { font-weight: 900; background: #f1f5f9 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .global-attendance-print-table thead { display: table-header-group !important; }
        .global-attendance-print-table tr { break-inside: avoid !important; page-break-inside: avoid !important; }
        .global-attendance-print-center { text-align: center; }
        .global-attendance-print-status { display: inline-block; border: 0.35mm solid currentColor; border-radius: 999px; padding: 1.2mm 3mm; font-weight: 800; white-space: nowrap; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .global-attendance-print-status-present { background: #d1fae5 !important; color: #047857 !important; }
        .global-attendance-print-status-checkout-on-time { background: #ccfbf1 !important; color: #0f766e !important; border-color: #0f766e !important; }
        .global-attendance-print-status-missing-checkout { background: #fee2e2 !important; color: #b91c1c !important; }
        .global-attendance-print-status-late { background: #fef3c7 !important; color: #b45309 !important; }
        .global-attendance-print-status-early-leave { background: #ffedd5 !important; color: #c2410c !important; }
        .global-attendance-print-status-absent { background: #fee2e2 !important; color: #b91c1c !important; }
        .global-attendance-print-status-leave { background: #ede9fe !important; color: #6d28d9 !important; }
        .global-attendance-print-status-permission { background: #e0f2fe !important; color: #0369a1 !important; }
        .global-attendance-print-status-escaped { background: #7f1d1d !important; color: #fff !important; }
        .global-attendance-print-status-rest { background: #f1f5f9 !important; color: #475569 !important; }
        .global-attendance-print-status-holiday { background: #f3e8ff !important; color: #7e22ce !important; }
        .global-attendance-print-status-not-started { background: #f1f5f9 !important; color: #64748b !important; }
        .global-attendance-print-status-invalid { background: #e2e8f0 !important; color: #334155 !important; }
        .global-attendance-print-summary { display: flex; align-items: center; justify-content: center; gap: 10mm; margin-top: 4mm; padding-top: 3mm; border-top: 0.5mm solid #111; font-size: 11pt; font-weight: 900; break-inside: avoid; page-break-inside: avoid; }
        .global-attendance-print-summary-item { white-space: nowrap; }
      }
    `}</style>
        {report?.days === 1 && (
          <div className="global-attendance-print service-report" dir="rtl">
            <header className="global-attendance-print-header">
              {(() => {
                const session = getManagerSession();
                const role =
                  session?.role === "owner"
                    ? "مالك"
                    : session?.role === "manager"
                      ? "مدير"
                      : "غير محدد";
                const issuerName =
                  session?.name ||
                  (session?.role === "owner"
                    ? reportSettings.ownerName
                    : session?.role === "manager"
                      ? reportSettings.managerName
                      : "") ||
                  "غير محدد";
                const qrValue = JSON.stringify({
                  reportDate: report.from,
                  extractedAt: printGeneratedAt,
                  extractedAtDamascus: new Date(
                    printGeneratedAt,
                  ).toLocaleString("ar", {
                    timeZone: getSystemTimeZone(),
                    dateStyle: "medium",
                    timeStyle: "medium",
                  }),
                  extractedAtSystemTimeZone: new Date(
                    printGeneratedAt,
                  ).toLocaleString("ar", {
                    timeZone: getSystemTimeZone(),
                    dateStyle: "medium",
                    timeStyle: "medium",
                  }),
                  timezone: getSystemTimeZone(),
                  extractedBy: issuerName,
                  role,
                });
                return (
                  <div className="global-attendance-print-qr">
                    <QRCodeSVG
                      value={qrValue}
                      size={128}
                      level="H"
                      includeMargin
                    />
                  </div>
                );
              })()}
              {reportSettings.brandLogo && (
                <img
                  src={reportSettings.brandLogo}
                  alt="شعار الشركة"
                  className="global-attendance-print-logo"
                />
              )}
              <div className="global-attendance-print-company">
                {reportSettings.brandName || "HADIR"}
              </div>
              <div className="global-attendance-print-title">
                سجل الحضور والانصراف ليوم{" "}
                {(() => {
                  const d = new Date(`${report.from}T12:00:00`);
                  return `${["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"][d.getDay()]} ${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
                })()}
              </div>
            </header>
            <table className="global-attendance-print-table">
              <thead>
                <tr>
                  <th>ت</th>
                  <th>اسم الموظف</th>
                  <th>الاختصاص</th>
                  <th>الحالة</th>
                  <th>الحضور</th>
                  <th>الانصراف</th>
                  <th>ملاحظات</th>
                </tr>
              </thead>
              <tbody>
                {[...rows]
                  .sort((a, b) => {
                    const order = Array.isArray(reportSettings.specialties)
                      ? reportSettings.specialties
                      : [];
                    const specialtyIndex = (row: ProfessionalAttendanceRow) => {
                      const employee = employees.find(
                        (e) => String(e.id) === String(row.employeeId),
                      );
                      const employeeSpecialties = Array.isArray(
                        employee?.specialties,
                      )
                        ? employee.specialties.map((s) => String(s))
                        : [];
                      const index = employeeSpecialties.reduce(
                        (best, specialty) => {
                          const i = order.indexOf(specialty);
                          return i >= 0 && (best < 0 || i < best) ? i : best;
                        },
                        -1,
                      );
                      return index < 0 ? order.length : index;
                    };
                    const ai = specialtyIndex(a),
                      bi = specialtyIndex(b);
                    return (
                      ai - bi ||
                      String(a.employeeName || "").localeCompare(
                        String(b.employeeName || ""),
                        "ar",
                      )
                    );
                  })
                  .map((r, i) => {
                    const displayStatus = reportStatus(r);
                    const statusClass =
                      displayStatus === "MISSING_CHECKOUT"
                        ? "missing-checkout"
                        : displayStatus === "CHECKOUT_ON_TIME"
                          ? "checkout-on-time"
                          : displayStatus === "EARLY_LEAVE"
                            ? "early-leave"
                        : r.status === "PRESENT"
                          ? "present"
                          : r.status === "LATE"
                            ? "late"
                            : r.status === "ABSENT"
                              ? "absent"
                              : r.status === "LEAVE"
                                ? "leave"
                                : r.status === "PERMISSION"
                                  ? "permission"
                                  : r.status === "ESCAPED"
                                    ? "escaped"
                                    : r.status === "REST"
                                      ? "rest"
                                      : r.status === "HOLIDAY"
                                        ? "holiday"
                                        : r.status === "NOT_STARTED"
                                          ? "not-started"
                                          : "invalid";
                    return (
                      <tr key={`${r.attendanceDay}-${r.employeeId}`}>
                        <td className="global-attendance-print-center">
                          {i + 1}
                        </td>
                        <td>
                          <strong>{r.employeeName}</strong>
                        </td>
                        <td>
                          {employees.find(
                            (e) => String(e.id) === String(r.employeeId),
                          )?.specialties?.[0] || "بيانات الاختصاص غير محددة"}
                        </td>
                        <td className="global-attendance-print-center">
                          <span
                            className={`global-attendance-print-status global-attendance-print-status-${statusClass}`}
                          >
                            {labels[displayStatus] || displayStatus}
                          </span>
                        </td>
                        <td className="global-attendance-print-center">
                          {r.checkInAt
                            ? new Date(r.checkInAt).toLocaleTimeString("ar", {
                                timeZone: getSystemTimeZone(),
                                hour: "2-digit",
                                minute: "2-digit",
                              })
                            : "—"}
                        </td>
                        <td className="global-attendance-print-center">
                          {r.checkOutAt
                            ? new Date(r.checkOutAt).toLocaleTimeString("ar", {
                                timeZone: getSystemTimeZone(),
                                hour: "2-digit",
                                minute: "2-digit",
                              })
                            : "—"}
                        </td>
                        <td>{dailyPrintNote(r)}</td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
            <div className="global-attendance-print-summary">
              <span className="global-attendance-print-summary-item">
                مجموع الموظفين: {[...rows].length}
              </span>
              <span className="global-attendance-print-summary-item">
                الحضور:{" "}
                {
                  [...rows].filter(
                    (r) => r.status === "PRESENT" || r.status === "LATE",
                  ).length
                }
              </span>
              <span className="global-attendance-print-summary-item">
                الغياب: {[...rows].filter((r) => r.status === "ABSENT").length}
              </span>
              <span className="global-attendance-print-summary-item">
                الإذن:{" "}
                {[...rows].filter((r) => r.status === "PERMISSION").length}
              </span>
            </div>
          </div>
        )}

        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="p-5">
            <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
              <div>
                <div className="text-xs font-bold text-primary">
                  HADIR · نظام إدارة الحضور والدوام
                </div>
                <h1 className="mt-2 text-2xl font-black">
                  تقارير الحضور والدوام
                </h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  متابعة الحضور والساعات والاستثناءات للفترة المحددة.
                </p>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-xs font-bold">
                  من
                  <input
                    type="date"
                    value={from}
                    onChange={(event) => setFrom(event.target.value)}
                    className="mt-1 block h-10 rounded-md border bg-background px-3"
                  />
                </label>
                <label className="text-xs font-bold">
                  إلى
                  <input
                    type="date"
                    value={to}
                    onChange={(event) => setTo(event.target.value)}
                    className="mt-1 block h-10 rounded-md border bg-background px-3"
                  />
                </label>
                <label className="text-xs font-bold">
                  الموظف
                  <select
                    value={employeeId}
                    onChange={(event) => setEmployeeId(event.target.value)}
                    className="mt-1 block h-10 min-w-52 rounded-md border bg-background px-3"
                  >
                    <option value="">كل الموظفين</option>
                    {employees.map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.name} · {employee.jobNumber}
                      </option>
                    ))}
                  </select>
                </label>
                <Button onClick={() => void load()} disabled={loading}>
                  {loading ? (
                    <RefreshCw className="ml-2 h-4 w-4 animate-spin" />
                  ) : (
                    <CalendarDays className="ml-2 h-4 w-4" />
                  )}
                  تحديث
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {error && (
          <Card className="border-destructive/30">
            <CardContent className="p-4 text-sm text-destructive">
              {error}
            </CardContent>
          </Card>
        )}

        {loading && !report && (
          <Card>
            <CardContent className="p-10 text-center text-muted-foreground">
              جاري بناء التقرير من طبقة البيانات الرسمية…
            </CardContent>
          </Card>
        )}

        {report && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Kpi
                title="الموظفون"
                value={report.summary.employees}
                detail={`${report.summary.employeeDays} سجل موظف/يوم`}
                icon={Users}
              />
              <Kpi
                title="الحضور"
                value={report.summary.present + report.summary.late}
                detail={`معدل الحضور ${report.summary.attendanceRate.toFixed(1)}%`}
                icon={BarChart3}
              />
              <Kpi
                title="الساعات"
                value={fmt(report.summary.workedMinutes)}
                detail={`المتوقع ${fmt(report.summary.expectedMinutes)}`}
                icon={Clock3}
              />
              <Kpi
                title="الاستثناءات"
                value={exceptions.length}
                detail={`تأخر ${report.summary.lateMinutes}د · إضافي ${report.summary.overtimeMinutes}د`}
                icon={TriangleAlert}
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                variant={tab === "overview" ? "default" : "outline"}
                onClick={() => setTab("overview")}
              >
                الرسوم البيانية
              </Button>
              <Button
                variant={tab === "daily" ? "default" : "outline"}
                onClick={() => setTab("daily")}
              >
                السجل اليومي
              </Button>
              <Button
                variant={tab === "employees" ? "default" : "outline"}
                onClick={() => setTab("employees")}
              >
                الموظفون
              </Button>
              <Button
                variant={tab === "exceptions" ? "default" : "outline"}
                onClick={() => setTab("exceptions")}
              >
                الاستثناءات
              </Button>
            </div>

            {tab === "overview" && (
              <div className="space-y-5">
                <div className="grid gap-5 lg:grid-cols-5">
                  <Card className="lg:col-span-3">
                    <CardHeader>
                      <CardTitle className="text-lg">
                        الحضور والانضباط حسب اليوم
                      </CardTitle>
                      <CardDescription className="leading-6">
                        الأعمدة تعرض الأعداد اليومية. معدل الحضور = (حاضر +
                        متأخر) ÷ (حاضر + متأخر + غياب)، والانضباط بالوقت = حاضر
                        ÷ (حاضر + متأخر).
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="h-[350px]">
                      {attendanceTrend.length ? (
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart
                            data={attendanceTrend}
                            margin={{ top: 12, right: 8, left: 0, bottom: 8 }}
                          >
                            <CartesianGrid
                              vertical={false}
                              stroke="#e2e8f0"
                              strokeDasharray="3 3"
                            />
                            <XAxis
                              dataKey="attendanceDay"
                              tickFormatter={formatChartDate}
                              tick={{ fontSize: 11, fill: "#64748b" }}
                              axisLine={false}
                              tickLine={false}
                              minTickGap={16}
                            />
                            <YAxis
                              yAxisId="count"
                              allowDecimals={false}
                              tick={{ fontSize: 11, fill: "#64748b" }}
                              axisLine={false}
                              tickLine={false}
                              width={34}
                            />
                            <YAxis
                              yAxisId="rate"
                              orientation="right"
                              domain={[0, 100]}
                              tickFormatter={(value) =>
                                `${Math.round(Number(value))}%`
                              }
                              tick={{ fontSize: 11, fill: "#64748b" }}
                              axisLine={false}
                              tickLine={false}
                              width={42}
                            />
                            <Tooltip
                              labelFormatter={(value) =>
                                formatChartDate(String(value))
                              }
                              formatter={(value, name) => {
                                const label = String(name);
                                const isRate =
                                  label.includes("معدل") ||
                                  label.includes("الانضباط");
                                return [
                                  isRate
                                    ? `${Number(value).toFixed(1)}%`
                                    : Number(value).toLocaleString("ar"),
                                  label,
                                ];
                              }}
                              contentStyle={{
                                ...chartTooltipStyle,
                              }}
                              labelStyle={chartTooltipLabelStyle}
                            />
                            <Legend
                              iconSize={8}
                              wrapperStyle={{
                                color: "hsl(var(--muted-foreground))",
                                fontSize: 11,
                                paddingTop: 8,
                              }}
                            />
                            <Bar
                              yAxisId="count"
                              dataKey="present"
                              name="حاضر"
                              stackId="attendance"
                              fill="hsl(var(--chart-present))"
                              barSize={22}
                            />
                            <Bar
                              yAxisId="count"
                              dataKey="late"
                              name="حضور متأخر"
                              stackId="attendance"
                              fill="hsl(var(--chart-late))"
                              barSize={22}
                            />
                            <Bar
                              yAxisId="count"
                              dataKey="checkoutOnTime"
                              name="انصرف في الموعد"
                              stackId="attendance"
                              fill="hsl(var(--chart-checkout-on-time))"
                              barSize={22}
                            />
                            <Bar
                              yAxisId="count"
                              dataKey="earlyLeave"
                              name="انصرف قبل الموعد"
                              stackId="attendance"
                              fill="hsl(var(--chart-early-leave))"
                              barSize={22}
                            />
                            <Bar
                              yAxisId="count"
                              dataKey="absent"
                              name="غائب"
                              stackId="attendance"
                              fill="hsl(var(--chart-absent))"
                              radius={[4, 4, 0, 0]}
                              barSize={22}
                            />
                            <Line
                              yAxisId="rate"
                              type="monotone"
                              dataKey="attendanceRate"
                              name="معدل الحضور"
                              stroke="hsl(var(--chart-present))"
                              strokeWidth={2.5}
                              dot={{
                                r: 3,
                                fill: "hsl(var(--chart-present))",
                                stroke: "hsl(var(--card))",
                              }}
                              activeDot={{ r: 5 }}
                            />
                            <Line
                              yAxisId="rate"
                              type="monotone"
                              dataKey="punctualityRate"
                              name="الانضباط"
                              stroke="hsl(var(--chart-punctuality))"
                              strokeWidth={2.5}
                              strokeDasharray="5 4"
                              dot={{
                                r: 3,
                                fill: "hsl(var(--chart-punctuality))",
                                stroke: "hsl(var(--card))",
                              }}
                              activeDot={{ r: 5 }}
                            />
                          </ComposedChart>
                        </ResponsiveContainer>
                      ) : (
                        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                          لا توجد بيانات حضور ضمن الفترة المحددة.
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  <Card className="lg:col-span-2">
                    <CardHeader>
                      <CardTitle className="text-lg">
                        توزيع حالات الدوام
                      </CardTitle>
                      <CardDescription>
                        الأشرطة تعرض عدد السجلات؛ تظهر النسبة من الإجمالي عند
                        تمرير المؤشر أو لمس الشريط. الراحة و«لم يبدأ» ليست
                        غياباً.
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="h-[350px]">
                      {statusChartData.length ? (
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={statusChartData}
                            layout="vertical"
                            margin={{ top: 8, right: 48, left: 4, bottom: 8 }}
                          >
                            <CartesianGrid
                              horizontal={false}
                              stroke="#e2e8f0"
                              strokeDasharray="3 3"
                            />
                            <XAxis
                              type="number"
                              allowDecimals={false}
                              tick={{ fontSize: 11, fill: "#64748b" }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              type="category"
                              dataKey="name"
                              width={98}
                              tick={{ fontSize: 11, fill: "#475569" }}
                              axisLine={false}
                              tickLine={false}
                              interval={0}
                            />
                            <Tooltip
                              formatter={(value, _name, entry) => [
                                `${Number(value).toLocaleString("ar")} سجل · ${Number((entry.payload as { percentage?: number } | undefined)?.percentage || 0).toFixed(1)}%`,
                                "الحصة من الإجمالي",
                              ]}
                              contentStyle={{
                                ...chartTooltipStyle,
                              }}
                              labelStyle={chartTooltipLabelStyle}
                            />
                            <Bar
                              dataKey="value"
                              name="عدد السجلات"
                              radius={[0, 6, 6, 0]}
                              barSize={18}
                            >
                              {statusChartData.map((item) => (
                                <Cell key={item.name} fill={item.color} />
                              ))}
                              <LabelList
                                dataKey="value"
                                position="right"
                                fill="hsl(var(--foreground))"
                                fontSize={12}
                              />
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      ) : (
                        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                          لا توجد سجلات لتوزيعها.
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>

                <div className="grid gap-5 lg:grid-cols-2">
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-lg">
                        الساعات المجدولة مقابل المثبتة
                      </CardTitle>
                      <CardDescription>
                        الساعات المثبتة تُحتسب بعد تسجيل الانصراف؛ وقد تقل أثناء
                        اليوم أو عند وجود مناوبات مفتوحة.
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="h-[310px]">
                      {daily.length ? (
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={daily}
                            margin={{ top: 12, right: 12, left: 4, bottom: 8 }}
                          >
                            <CartesianGrid
                              vertical={false}
                              stroke="#e2e8f0"
                              strokeDasharray="3 3"
                            />
                            <XAxis
                              dataKey="attendanceDay"
                              tickFormatter={formatChartDate}
                              tick={{ fontSize: 11, fill: "#64748b" }}
                              axisLine={false}
                              tickLine={false}
                              minTickGap={16}
                            />
                            <YAxis
                              tick={{ fontSize: 11, fill: "#64748b" }}
                              tickFormatter={(value) =>
                                `${Math.round(Number(value) / 60)}س`
                              }
                              axisLine={false}
                              tickLine={false}
                              width={42}
                            />
                            <Tooltip
                              labelFormatter={(value) =>
                                formatChartDate(String(value))
                              }
                              formatter={(value, name) => [
                                fmt(Number(value)),
                                String(name),
                              ]}
                              contentStyle={{
                                ...chartTooltipStyle,
                              }}
                              labelStyle={chartTooltipLabelStyle}
                            />
                            <Legend
                              iconSize={8}
                              wrapperStyle={{
                                color: "hsl(var(--muted-foreground))",
                                fontSize: 12,
                              }}
                            />
                            <Bar
                              dataKey="expectedMinutes"
                              name="ساعات مجدولة"
                              fill="hsl(var(--chart-scheduled))"
                              radius={[4, 4, 0, 0]}
                            />
                            <Bar
                              dataKey="workedMinutes"
                              name="ساعات مثبتة بانصراف"
                              fill="hsl(var(--chart-present))"
                              radius={[4, 4, 0, 0]}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      ) : (
                        <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                          لا توجد ساعات مجدولة ضمن الفترة.
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader className="flex flex-row items-start justify-between gap-3">
                      <div className="space-y-1.5">
                        <CardTitle className="text-lg">
                          الاستثناءات التي تحتاج متابعة
                        </CardTitle>
                        <CardDescription>
                          مرتبة من الأكثر تكراراً؛ افتح السجل لمراجعة الحالات
                          والموظفين المعنيين.
                        </CardDescription>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setTab("exceptions")}
                        disabled={!exceptionChartData.length}
                      >
                        فتح السجل
                      </Button>
                    </CardHeader>
                    <CardContent className="h-[310px]">
                      {exceptionChartData.length ? (
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={exceptionChartData}
                            layout="vertical"
                            margin={{ top: 8, right: 40, left: 8, bottom: 8 }}
                          >
                            <CartesianGrid
                              horizontal={false}
                              stroke="#e2e8f0"
                              strokeDasharray="3 3"
                            />
                            <XAxis
                              type="number"
                              allowDecimals={false}
                              tick={{ fontSize: 11, fill: "#64748b" }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              type="category"
                              dataKey="name"
                              width={150}
                              tick={{ fontSize: 11, fill: "#475569" }}
                              axisLine={false}
                              tickLine={false}
                              interval={0}
                            />
                            <Tooltip
                              formatter={(value) => [
                                `${Number(value).toLocaleString("ar")} مرة`,
                                "التكرار",
                              ]}
                              contentStyle={{
                                ...chartTooltipStyle,
                              }}
                              labelStyle={chartTooltipLabelStyle}
                            />
                            <Bar
                              dataKey="value"
                              name="عدد الحالات"
                              radius={[0, 6, 6, 0]}
                              barSize={20}
                            >
                              {exceptionChartData.map((item) => (
                                <Cell key={item.code} fill={item.color} />
                              ))}
                              <LabelList
                                dataKey="value"
                                position="right"
                                fill="#475569"
                                fontSize={11}
                              />
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      ) : (
                        <div className="flex h-full items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">
                          لا توجد استثناءات مسجلة في الفترة المحددة.
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>
              </div>
            )}

            {tab === "daily" && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">
                    السجل اليومي الرسمي · {report.from} → {report.to}
                  </CardTitle>
                </CardHeader>
                <CardContent className="overflow-x-auto">
                  <table className="w-full min-w-[1050px] text-center text-sm">
                    <thead>
                      <tr className="border-b text-center">
                        {[
                          "التاريخ",
                          "الموظف",
                          "الحالة",
                          "الحضور",
                          "الانصراف",
                          "العمل",
                          "التأخر",
                          "المبكر",
                          "الإضافي",
                          "الاستثناء",
                        ].map((heading) => (
                          <th key={heading} className="p-3">
                            {heading}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr
                          key={`${row.attendanceDay}-${row.employeeId}`}
                          tabIndex={0}
                          className="cursor-pointer border-b hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                          onClick={(event) =>
                            void openDetail(
                              row.attendanceDay,
                              row.employeeId,
                              event.currentTarget,
                            )
                          }
                          onKeyDown={(event) => {
                            if (
                              event.target === event.currentTarget &&
                              (event.key === "Enter" || event.key === " ")
                            ) {
                              event.preventDefault();
                              void openDetail(
                                row.attendanceDay,
                                row.employeeId,
                                event.currentTarget,
                              );
                            }
                          }}
                        >
                          <td className="p-3">{row.attendanceDay}</td>
                          <td className="p-3 font-semibold">
                            <button
                              type="button"
                              className="text-center font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              onClick={(event) => {
                                event.stopPropagation();
                                void openDetail(
                                  row.attendanceDay,
                                  row.employeeId,
                                  event.currentTarget,
                                );
                              }}
                            >
                              {row.employeeName}
                            </button>
                            <div className="text-xs text-muted-foreground">
                              {row.jobNumber || "—"}
                            </div>
                          </td>
                          <td className="p-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${statusBadgeClasses[reportStatus(row)] || "bg-primary/10 text-primary"}`}
                              >
                                {labels[reportStatus(row)] || reportStatus(row)}
                              </span>
                            </div>
                          </td>
                          <td className="p-3">
                            {row.checkInAt
                              ? new Date(row.checkInAt).toLocaleTimeString(
                                  "ar",
                                  {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                    timeZone: getSystemTimeZone(),
                                  },
                                )
                              : "—"}
                          </td>
                          <td className="p-3">
                            {row.checkOutAt
                              ? new Date(row.checkOutAt).toLocaleTimeString(
                                  "ar",
                                  {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                    timeZone: getSystemTimeZone(),
                                  },
                                )
                              : "—"}
                          </td>
                          <td className="p-3">{fmt(row.workedMinutes || 0)}</td>
                          <td className="p-3">{row.lateMinutes}د</td>
                          <td className="p-3">{row.earlyLeaveMinutes}د</td>
                          <td className="p-3">{row.overtimeMinutes}د</td>
                          <td className="p-3">
                            {row.notes ||
                              getExceptionLabel(row.exceptionCode, row.status)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            )}

            {tab === "employees" && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">تحليل الموظفين</CardTitle>
                </CardHeader>
                <CardContent className="overflow-x-auto">
                  <table className="w-full min-w-[900px] text-center text-sm">
                    <thead>
                      <tr className="border-b text-center">
                        {[
                          "الموظف",
                          "الأيام",
                          "حاضر",
                          "حضور متأخر",
                          "غائب",
                          "حضور دون تسجيل انصراف",
                          "العمل",
                          "التأخر",
                          "الإضافي",
                        ].map((heading) => (
                          <th key={heading} className="p-3">
                            {heading}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rankedEmployees.map((row) => (
                        <tr
                          key={row.employeeId}
                          className="cursor-pointer border-b hover:bg-muted/50"
                          onClick={() => {
                            setEmployeeId(row.employeeId);
                            setTab("daily");
                          }}
                        >
                          <td className="p-3 font-semibold">
                            {row.employeeName}
                            <div className="text-xs text-muted-foreground">
                              {row.jobNumber || "—"}
                            </div>
                          </td>
                          <td className="p-3">{row.days}</td>
                          <td className="p-3">{row.present}</td>
                          <td className="p-3">{row.late}</td>
                          <td className="p-3">{row.absent}</td>
                          <td className="p-3">{row.open}</td>
                          <td className="p-3">{fmt(row.workedMinutes)}</td>
                          <td className="p-3">{row.lateMinutes}د</td>
                          <td className="p-3">{row.overtimeMinutes}د</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            )}

            {tab === "exceptions" && (
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">
                    مركز الاستثناءات والتتبع
                  </CardTitle>
                </CardHeader>
                <CardContent className="overflow-x-auto">
                  <table className="w-full min-w-[900px] text-center text-sm">
                    <thead>
                      <tr className="border-b text-center">
                        <th className="p-3">التاريخ</th>
                        <th className="p-3">الموظف</th>
                        <th className="p-3">الكود</th>
                        <th className="p-3">الحالة</th>
                        <th className="p-3">الدقائق</th>
                        <th className="p-3">الحضور</th>
                        <th className="p-3">الطلبات</th>
                        <th className="p-3">التدقيق</th>
                      </tr>
                    </thead>
                    <tbody>
                      {exceptions.map((item, index) => (
                        <tr
                          key={`${item.employeeId}-${item.attendanceDay}-${index}`}
                          tabIndex={0}
                          className="cursor-pointer border-b hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                          onClick={(event) =>
                            void openDetail(
                              item.attendanceDay,
                              item.employeeId,
                              event.currentTarget,
                            )
                          }
                        >
                          <td className="p-3">{item.attendanceDay}</td>
                          <td className="p-3 font-semibold">
                            {item.employeeName}
                          </td>
                          <td className="p-3">{item.code}</td>
                          <td className="p-3">
                            {labels[
                              item.code === "MISSING_CHECKOUT"
                                ? "MISSING_CHECKOUT"
                                : item.status
                            ] || item.status}
                          </td>
                          <td className="p-3">{item.minutes}د</td>
                          <td className="p-3">
                            {item.attendanceEventIds.length}
                          </td>
                          <td className="p-3">{item.requestIds.length}</td>
                          <td className="p-3">{item.auditIds.length}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!exceptions.length && (
                    <div className="p-8 text-center text-muted-foreground">
                      لا توجد استثناءات في الفترة المحددة.
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            <Card className="bg-muted/30">
              <CardContent className="flex flex-wrap justify-between gap-2 p-4 text-xs text-muted-foreground">
                <span>
                  المصدر: {report.integrity.sourceOfTruth} ←{" "}
                  {report.integrity.rawSource}
                </span>
                <span>
                  الإصدار {report.reportVersion} · {report.timezone} ·{" "}
                  {report.dataQuality.complete
                    ? "جودة مكتملة"
                    : "توجد بيانات تحتاج مراجعة"}
                </span>
              </CardContent>
            </Card>
          </>
        )}
      </div>

      <Dialog
        open={detail !== null || detailLoading || detailError !== null}
        onOpenChange={(open) => {
          if (!open) closeDetail();
        }}
      >
        <DialogContent
          className="max-w-4xl overflow-y-auto translate-y-0"
          dir="rtl"
          style={{
            top: "calc(var(--hadir-manager-topbar-h, 138px) + 12px)",
            maxHeight:
              "calc(100dvh - var(--hadir-manager-topbar-h, 138px) - 24px)",
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            requestAnimationFrame(() => {
              detailReturnFocusRef.current?.focus({ preventScroll: true });
              window.scrollTo({
                top: detailScrollYRef.current,
                behavior: "auto",
              });
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>تفصيل سجل الحضور</DialogTitle>
            <DialogDescription>
              تفصيل قراءة فقط مرتبط بسجل التقرير ومصادره الأصلية.
            </DialogDescription>
          </DialogHeader>

          <div className="flex justify-start">
            <Button variant="outline" size="sm" onClick={closeDetail}>
              العودة إلى السجل اليومي
            </Button>
          </div>

          {detailLoading && (
            <div className="p-8 text-center text-muted-foreground">
              جاري تحميل السجل والمصادر المرتبطة…
            </div>
          )}

          {detailError && (
            <div className="rounded-md border border-destructive/30 p-4 text-sm text-destructive">
              {detailError}
            </div>
          )}

          {detail && (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Card>
                  <CardContent className="p-4">
                    <div className="text-xs text-muted-foreground">الموظف</div>
                    <div className="mt-1 font-bold">
                      {detail.fact.employeeName}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {detail.fact.jobNumber || "—"}
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <div className="text-xs text-muted-foreground">
                      اليوم / الحالة
                    </div>
                    <div className="mt-1 font-bold">
                      {detail.fact.attendanceDay}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${statusBadgeClasses[detail.fact.exceptionCode === "MISSING_CHECKOUT" ? "MISSING_CHECKOUT" : detail.fact.status] || "bg-primary/10 text-primary"}`}
                      >
                        {labels[
                          detail.fact.exceptionCode === "MISSING_CHECKOUT"
                            ? "MISSING_CHECKOUT"
                            : detail.fact.status
                        ] || detail.fact.status}
                      </span>
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <div className="text-xs text-muted-foreground">
                      الحضور / الانصراف
                    </div>
                    <div className="mt-1 text-sm">
                      {formatDateTime(detail.fact.checkInAt)}
                    </div>
                    <div className="text-sm">
                      {formatDateTime(detail.fact.checkOutAt)}
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <div className="text-xs text-muted-foreground">الساعات</div>
                    <div className="mt-1 font-bold">
                      {fmt(Number(detail.fact.workedMinutes || 0))}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      متوقع {fmt(Number(detail.fact.expectedMinutes || 0))}
                    </div>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">الجدول والحساب</CardTitle>
                </CardHeader>
                <CardContent className="grid gap-2 text-sm sm:grid-cols-2">
                  <div>
                    بداية الدوام: <b>{detail.fact.scheduledStart || "—"}</b>
                  </div>
                  <div>
                    نهاية الدوام: <b>{detail.fact.scheduledEnd || "—"}</b>
                  </div>
                  <div>
                    التأخر: <b>{detail.fact.lateMinutes}د</b>
                  </div>
                  <div>
                    الانصراف المبكر: <b>{detail.fact.earlyLeaveMinutes}د</b>
                  </div>
                  <div>
                    الإضافي: <b>{detail.fact.overtimeMinutes}د</b>
                  </div>
                  <div>
                    الملاحظات:{" "}
                    <b>
                      {getExceptionLabel(
                        detail.fact.exceptionCode,
                        detail.fact.status,
                      )}
                    </b>
                  </div>
                  <div>
                    مصدر الحساب: <b>{detail.fact.calculationSource}</b>
                  </div>
                  <div>
                    إصدار الحساب: <b>{detail.fact.calculationVersion}</b>
                  </div>
                  <div>
                    جودة التاريخ: <b>{detail.fact.historicalDataQuality}</b>
                  </div>
                  <div>
                    سبب الجودة: <b>{detail.fact.dataQualityReason || "—"}</b>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    سجل الحضور الخام المرتبط ({detail.sources.attendance.length}
                    )
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {detail.sources.attendance.map((item) => (
                    <div
                      key={String(item.id)}
                      className="rounded-md border p-3 text-xs"
                    >
                      <div className="font-bold">ID: {String(item.id)}</div>
                      <div className="mt-1 grid gap-1 sm:grid-cols-2">
                        <div>النوع: {String(item.type || "—")}</div>
                        <div>الوقت: {formatDateTime(item.timestamp)}</div>
                        <div>الموقع: {String(item.location_id || "—")}</div>
                        <div>الجهاز: {String(item.device_id || "—")}</div>
                        <div>
                          المسافة: {String(item.distance_meters ?? "—")}
                        </div>
                        <div>
                          الإحداثيات: {String(item.lat ?? "—")},{" "}
                          {String(item.lng ?? "—")}
                        </div>
                      </div>
                    </div>
                  ))}
                  {!detail.sources.attendance.length && (
                    <div className="text-sm text-muted-foreground">
                      لا توجد سجلات حضور مرتبطة بهذا الاستنتاج.
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    الطلبات المرتبطة ({detail.sources.requests.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {detail.sources.requests.map((item) => (
                    <div
                      key={String(item.id)}
                      className="rounded-md border p-3 text-xs"
                    >
                      <div className="font-bold">ID: {String(item.id)}</div>
                      <div className="mt-1 grid gap-1 sm:grid-cols-2">
                        <div>النوع: {String(item.type || "—")}</div>
                        <div>الحالة: {String(item.status || "—")}</div>
                        <div>من: {String(item.start_date || "—")}</div>
                        <div>إلى: {String(item.end_date || "—")}</div>
                        <div className="sm:col-span-2">
                          السبب: {String(item.reason || "—")}
                        </div>
                      </div>
                    </div>
                  ))}
                  {!detail.sources.requests.length && (
                    <div className="text-sm text-muted-foreground">
                      لا توجد طلبات مرتبطة.
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    سجل التدقيق المرتبط ({detail.sources.audit.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {detail.sources.audit.map((item) => (
                    <div
                      key={String(item.id)}
                      className="rounded-md border p-3 text-xs"
                    >
                      <div className="font-bold">ID: {String(item.id)}</div>
                      <div className="mt-1 grid gap-1 sm:grid-cols-2">
                        <div>الإجراء: {String(item.action || "—")}</div>
                        <div>النتيجة: {String(item.result || "—")}</div>
                        <div>الوقت: {formatDateTime(item.timestamp)}</div>
                        <div>الفاعل: {String(item.actor_name || "—")}</div>
                        <div className="sm:col-span-2">
                          السبب: {String(item.reason || "—")}
                        </div>
                      </div>
                    </div>
                  ))}
                  {!detail.sources.audit.length && (
                    <div className="text-sm text-muted-foreground">
                      لا توجد سجلات تدقيق مرتبطة.
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="bg-muted/30">
                <CardContent className="space-y-2 p-4 text-xs text-muted-foreground">
                  <div>
                    لقطة الجدول:{" "}
                    <code className="break-all">
                      {JSON.stringify(detail.fact.scheduleSnapshot)}
                    </code>
                  </div>
                  <div>
                    معرّفات المصدر: حضور{" "}
                    {detail.trace.attendanceEventIds.length} · طلبات{" "}
                    {detail.trace.requestIds.length} · تدقيق{" "}
                    {detail.trace.auditIds.length}
                  </div>
                  <div>
                    وضع القراءة:{" "}
                    {detail.trace.readOnly ? "قراءة فقط" : "غير معروف"} · لا
                    تعديل على الحضور الخام:{" "}
                    {detail.trace.noRawAttendanceMutation ? "نعم" : "غير معروف"}
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </ManagerLayout>
  );
}
