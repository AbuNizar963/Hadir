import AttendanceDataQualityNotice from "@/components/reports/AttendanceDataQualityNotice";
import { getAttendanceDataQualityLabel } from "@/lib/attendanceDataQuality";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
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
import { toast } from "@/components/system/ToastProvider";
import { downloadCSV } from "@/lib/csv";
import {
  BarChart3,
  CalendarDays,
  Clock3,
  Download,
  FileSpreadsheet,
  Printer,
  RefreshCw,
  TriangleAlert,
  Users,
  UserCheck,
  UserX,
  CalendarCheck,
  ClipboardCheck,
  Footprints,
  ClockAlert,
  MapPin,
  FileOutput,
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
import {
  buildAttendanceStatusPrintCss,
  getAttendanceDisplayStatus,
  getAttendanceStatusForegroundMap,
  getAttendanceStatusStyle,
} from "@/lib/attendanceStatus";
const PRINT_SITE_PIN_COLORS = [
  "#2563eb",
  "#dc2626",
  "#16a34a",
  "#ca8a04",
  "#111827",
] as const;

function getPrintSitePinColor(
  configuredColor: unknown,
  stableLocationKey: string,
): string {
  if (
    typeof configuredColor === "string" &&
    /^#[\da-f]{6}$/i.test(configuredColor)
  ) {
    return configuredColor;
  }

  let hash = 0;
  for (let index = 0; index < stableLocationKey.length; index += 1) {
    hash = (hash * 31 + stableLocationKey.charCodeAt(index)) >>> 0;
  }

  return PRINT_SITE_PIN_COLORS[hash % PRINT_SITE_PIN_COLORS.length];
}

const labels: Record<string, string> = {
  PRESENT: "حاضر",
  CHECKOUT_ON_TIME: "انصراف",
  SCHEDULED_CHECKOUT: "انصراف",
  LATE: "متأخر",
  EARLY_LEAVE: "انصراف مبكر",
  ABSENT: "غياب",
  LEAVE: "إجازة",
  PERMISSION: "إذن",
  REST: "راحة",
  ESCAPED: "هروب",
  NOT_STARTED: "لم يبدأ",
  HOLIDAY: "عطلة",
  INVALID: "خلل",
  MISSING_CHECKOUT: "ناقص انصراف",
};

const reportStatus = getAttendanceDisplayStatus;

const attendanceStatusPrintCss = buildAttendanceStatusPrintCss();
const chartStatusColors = getAttendanceStatusForegroundMap();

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
  PRESENT: "تم تسجيل حضور الموظف ضمن الوقت المحدد.",
  LATE: "تم تسجيل حضور الموظف بعد بداية الدوام.",
  ABSENT: "لم يُسجّل الموظف حضورًا خلال ساعات الدوام، ولا يوجد عذر معتمد يغطي هذا اليوم.",
  LEAVE: "الموظف في إجازة معتمدة تغطي هذا اليوم.",
  PERMISSION: "يوجد إذن معتمد للموظف خلال فترة الدوام.",
  REST: "هذا اليوم ضمن أيام الراحة المحددة للموظف.",
  ESCAPED: "رُصدت حالة هروب وتحتاج إلى مراجعة الإدارة.",
  NOT_STARTED: "لم يبدأ وقت دوام الموظف بعد.",
  INVALID: "تعذر تحديد حالة الدوام بسبب خلل في جدول الموظف؛ يلزم مراجعة الجدول.",
  HOLIDAY: "هذا اليوم عطلة رسمية ولا يوجد دوام مقرر.",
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

  if (row.exceptionCode === "ABSENT_NO_APPROVED_REASON")
    return dailyPrintStatusNotes.ABSENT;

  const note = String(row.notes ?? "").trim();
  if (!isPlaceholderNote(note)) return note;

  if (row.exceptionCode === "CHECKOUT_WITHOUT_CHECKIN")
    return "سُجّل الانصراف دون وجود تسجيل حضور لهذا اليوم.";
  if (row.exceptionCode === "MISSING_CHECKOUT")
    return "تم تسجيل الحضور، لكن لم يُسجّل وقت الانصراف.";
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
const formatDailyReportTitle = (value: string) => {
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return `سجل الحضور والانصراف ليوم ${value}`;
  const weekday = new Intl.DateTimeFormat("ar", {
    timeZone: getSystemTimeZone(),
    weekday: "long",
  }).format(date);
  const hijriParts = new Intl.DateTimeFormat(
    "ar-SA-u-ca-islamic-umalqura-nu-latn",
    {
      timeZone: getSystemTimeZone(),
      day: "numeric",
      month: "long",
      year: "numeric",
    },
  ).formatToParts(date);
  const part = (type: string) =>
    hijriParts.find((item) => item.type === type)?.value || "";
  return `سجل الحضور والانصراف لـ يوم ${weekday} الواقع في ${part("day")} ${part("month")} ${part("year")} هـ الموافق ${value.replace(/-/g, "/")} م`;
};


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

function PrintSummaryItem({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  value: number;
  icon: typeof Users;
  tone: "total" | "present" | "absent" | "leave" | "permission" | "escaped" | "late";
}) {
  return (
    <span className={`global-attendance-print-summary-item global-attendance-print-summary-${tone}`}>
      <Icon aria-hidden="true" className="global-attendance-print-summary-icon" />
      <span className="global-attendance-print-summary-label">{label}</span>
      <strong className="global-attendance-print-summary-value">
        {Number(value || 0).toLocaleString("ar")}
      </strong>
    </span>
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
  const detailRequestIdRef = useRef(0);
  const detailReturnFocusRef = useRef<HTMLElement | null>(null);
  const detailScrollYRef = useRef(0);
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
  const printGroups = useMemo(() => {
    const employeesById = new Map(
      employees.map((employee) => [String(employee.id), employee]),
    );
    const configuredLocations = reportSettings.locations || [];
    const locationsById = new Map(
      configuredLocations.map((location) => [String(location.id), location]),
    );
    const specialtyOrder = Array.isArray(reportSettings.specialties)
      ? reportSettings.specialties
      : [];
    const groups = new Map<
      string,
      { id: string; name: string; color?: string; rows: ProfessionalAttendanceRow[] }
    >();

    for (const row of rows) {
      const locationHistoryQuality =
        row.locationHistoryQuality ||
        row.assignmentHistoryQuality ||
        "unverified";
      const locationIsVerified = locationHistoryQuality !== "unverified";
      const locationId = locationIsVerified
        ? String(row.locationId || "")
        : "";
      const configuredLocation = locationId
        ? locationsById.get(locationId)
        : undefined;
      const locationName =
        locationHistoryQuality === "unverified"
          ? "غير موثق تاريخياً"
          : locationHistoryQuality === "current-day"
            ? String(
                row.locationName ||
                  configuredLocation?.name ||
                  "",
              ).trim() || "غير محدد"
            : String(row.locationName || configuredLocation?.name || "").trim() || "غير محدد";
      const groupId = locationId || `name:${locationName}`;
      const configuredColor = (
        configuredLocation as { color?: string } | undefined
      )?.color;
      const group = groups.get(groupId) || {
        id: groupId,
        name: locationName,
        color: configuredColor,
        rows: [],
      };
      group.rows.push(row);
      groups.set(groupId, group);
    }

    const specialtyIndex = (row: ProfessionalAttendanceRow) => {
      const employee = employeesById.get(String(row.employeeId));
      const specialtyHistoryQuality =
        row.specialtyHistoryQuality ||
        row.assignmentHistoryQuality ||
        "unverified";
      const specialties = Array.isArray(row.specialties) &&
        specialtyHistoryQuality !== "unverified"
        ? row.specialties.map((item) => String(item))
        : specialtyHistoryQuality === "current-day" &&
            Array.isArray(employee?.specialties)
          ? employee.specialties.map((item) => String(item))
          : [];
      const index = specialties.reduce((best, specialty) => {
        const current = specialtyOrder.indexOf(specialty);
        return current >= 0 && (best < 0 || current < best) ? current : best;
      }, -1);
      return index < 0 ? specialtyOrder.length : index;
    };

    return [...groups.values()]
      .map((group) => ({
        ...group,
        rows: [...group.rows].sort(
          (a, b) =>
            a.attendanceDay.localeCompare(b.attendanceDay) ||
            specialtyIndex(a) - specialtyIndex(b) ||
            String(a.employeeName || "").localeCompare(
              String(b.employeeName || ""),
              "ar",
            ),
        ),
      }))
      .sort((a, b) => {
        const ai = configuredLocations.findIndex(
          (location) => String(location.id) === a.id,
        );
        const bi = configuredLocations.findIndex(
          (location) => String(location.id) === b.id,
        );
        if (ai >= 0 || bi >= 0)
          return (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) -
            (bi < 0 ? Number.MAX_SAFE_INTEGER : bi);
        return a.name.localeCompare(b.name, "ar");
      });
  }, [rows, employees, reportSettings.locations, reportSettings.specialties]);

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

  const exportExcel = async () => {
    if (!report) return;

    const assignmentForExport = (row: ProfessionalAttendanceRow) => {
      const locationQuality =
        row.locationHistoryQuality ||
        row.assignmentHistoryQuality ||
        "unverified";
      const locationId =
        locationQuality === "unverified" ? "" : String(row.locationId || "");
      const configuredLocation = locationId
        ? (reportSettings.locations || []).find(
            (location) => String(location.id) === locationId,
          )
        : undefined;
      const location =
        locationQuality === "unverified"
          ? "غير موثق تاريخياً"
          : locationQuality === "current-day"
            ? String(row.locationName || configuredLocation?.name || "").trim() ||
              "غير محدد"
            : String(row.locationName || "").trim() || "غير محدد";

      const specialtyQuality =
        row.specialtyHistoryQuality ||
        row.assignmentHistoryQuality ||
        "unverified";
      if (specialtyQuality === "unverified") {
        return { location, specialty: "غير موثق تاريخياً" };
      }
      const currentEmployee = employees.find(
        (employee) => String(employee.id) === String(row.employeeId),
      );
      const specialties =
        specialtyQuality === "current-day" && !Array.isArray(row.specialties)
          ? currentEmployee?.specialties || []
          : row.specialties || [];
      const specialty = specialties
        .map((item) => String(item).trim())
        .filter((item) => item && item.toLocaleLowerCase() !== "general")
        .join("، ") || "غير محدد";

      return { location, specialty };
    };

    try {
      const { downloadProfessionalAttendanceReport } = await import(
        "@/lib/professionalReportExport"
      );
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
        dailyRows: rows.map((row) => {
          const assignment = assignmentForExport(row);
          return {
            employee: row.employeeName,
            jobNumber: row.jobNumber,
            location: assignment.location,
            specialty: assignment.specialty,
            attendanceSource: row.attendanceSource,
            date: row.attendanceDay,
            day: row.attendanceDay,
            status: labels[reportStatus(row)] || reportStatus(row),
            dataQuality: getAttendanceDataQualityLabel(row.historicalDataQuality),
            checkIn: row.checkInAt || "—",
            checkOut: row.checkOutAt || "—",
            worked: fmt(row.workedMinutes || 0),
            late: row.lateMinutes,
            early: row.earlyLeaveMinutes,
            detail: row.notes || getExceptionLabel(row.exceptionCode, row.status),
          };
        }),
        chartData: statusData.map(({ name, value }) => ({ label: name, value })),
        absenceRows: rows
          .filter((row) => row.status === "ABSENT")
          .map((row) => {
            const assignment = assignmentForExport(row);
            return {
              employee: row.employeeName,
              jobNumber: row.jobNumber,
              location: assignment.location,
              specialty: assignment.specialty,
              attendanceSource: row.attendanceSource,
              date: row.attendanceDay,
              day: row.attendanceDay,
              status: "غائب",
              checkIn: "—",
              checkOut: "—",
              worked: "—",
              late: 0,
              early: 0,
              detail: getExceptionLabel(row.exceptionCode, row.status),
            };
          }),
      });
    } catch (error) {
      console.error("تعذر تحميل مكوّن تصدير Excel.", error);
      toast.error("تعذر تجهيز ملف Excel. أعد المحاولة.");
    }
  };

  const printDailyReport = () => {
    if (!report) return;
    window.requestAnimationFrame(() => window.print());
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
        "جودة البيانات التاريخية",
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
        getAttendanceDataQualityLabel(row.historicalDataQuality),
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
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            aria-label="تحديث التقرير"
            title="تحديث التقرير"
            disabled={loading}
            onClick={() => void load()}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <Button
            size="icon"
            aria-label="طباعة التقرير"
            title="طباعة التقرير"
            disabled={!report}
            onClick={printDailyReport}
          >
            <Printer className="h-4 w-4" />
          </Button>
          <details className="relative">
            <summary
              aria-label="تصدير التقرير"
              title="تصدير التقرير"
              className="flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-md border bg-background text-foreground shadow-sm transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 [&::-webkit-details-marker]:hidden"
            >
              <FileOutput className="h-4 w-4" />
              <span className="sr-only">تصدير التقرير</span>
            </summary>
            <div className="absolute left-0 z-30 mt-2 grid min-w-36 gap-1 rounded-xl border bg-popover p-2 text-popover-foreground shadow-xl">
              <Button
                variant="ghost"
                className="justify-start"
                disabled={!report}
                onClick={(event) => {
                  void exportExcel();
                  event.currentTarget.closest("details")?.removeAttribute("open");
                }}
              >
                <FileSpreadsheet className="ml-2 h-4 w-4" />
                Excel
              </Button>
              <Button
                variant="ghost"
                className="justify-start"
                disabled={!report}
                onClick={(event) => {
                  exportCsv();
                  event.currentTarget.closest("details")?.removeAttribute("open");
                }}
              >
                <Download className="ml-2 h-4 w-4" />
                CSV
              </Button>
            </div>
          </details>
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
        .global-attendance-print-qr { position: absolute; top: 0; left: 0; width: 18mm; height: 18mm; display: flex; align-items: flex-start; justify-content: flex-start; }
        .global-attendance-print-qr svg { display: block; width: 18mm !important; height: 18mm !important; }
        .global-attendance-print-logo { display: block; width: 31mm !important; height: 31mm !important; max-width: 31mm !important; max-height: 31mm !important; object-fit: contain !important; margin: 0 auto 2mm; }
        .global-attendance-print-company { font-size: 18pt; font-weight: 900; margin-bottom: 2mm; }
        .global-attendance-print-title { font-size: 13pt; font-weight: 900; padding-bottom: 4mm; border-bottom: 0.5mm solid #111; }
        .global-attendance-print-table { width: 100% !important; max-width: 100% !important; box-sizing: border-box !important; border-collapse: separate !important; border-spacing: 0 !important; table-layout: auto !important; font-size: 8pt; border: 0.8mm solid #111 !important; border-radius: 2mm !important; overflow: hidden !important; }
        .global-attendance-print-table th, .global-attendance-print-table td { border: 0 !important; border-left: 0.25mm solid #111 !important; border-bottom: 0.25mm solid #111 !important; padding: 0.8mm 1.2mm !important; text-align: center !important; vertical-align: middle !important; box-sizing: border-box !important; line-height: 1.3 !important; }
        .global-attendance-print-table th:not(:last-child), .global-attendance-print-table td:not(:last-child) { width: 1% !important; white-space: nowrap !important; overflow-wrap: normal !important; word-break: normal !important; }
        .global-attendance-print-table th:last-child, .global-attendance-print-table td:last-child { width: auto !important; white-space: normal !important; overflow-wrap: anywhere !important; word-break: normal !important; }
        .global-attendance-print-table th:last-child, .global-attendance-print-table td:last-child { border-left: 0 !important; }
        .global-attendance-print-table thead tr:first-child th { border-top: 0 !important; }
        .global-attendance-print-table tbody tr:last-child td { border-bottom: 0 !important; }
        .global-attendance-print-table th:first-child, .global-attendance-print-table td:first-child { border-right: 0.25mm solid #111 !important; }
        .global-attendance-print-table th { font-weight: 900; background: #f1f5f9 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .global-attendance-print-site { margin: 0 0 3mm; break-inside: auto; page-break-inside: auto; }
        .global-attendance-print-site-title { display: flex; align-items: center; justify-content: center; gap: 2mm; margin: 3mm 0 1.5mm; padding: 1.5mm 2mm; border: 0.35mm solid #111; background: #f1f5f9 !important; text-align: center; font-size: 9pt; font-weight: 900; break-after: avoid; page-break-after: avoid; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .global-attendance-print-site-title svg { width: 4mm; height: 4mm; flex: 0 0 4mm; stroke: currentColor; stroke-width: 2.2; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        .global-attendance-print-table th:nth-child(5), .global-attendance-print-table td:nth-child(5),
        .global-attendance-print-table th:nth-child(6), .global-attendance-print-table td:nth-child(6) { width: auto !important; min-width: 13mm; padding-right: 2mm !important; padding-left: 2mm !important; white-space: nowrap !important; }
        .global-attendance-print-time { white-space: nowrap !important; text-align: center !important; }
        .global-attendance-print-notes { white-space: normal !important; overflow-wrap: anywhere !important; word-break: normal !important; line-height: 1.35 !important; }
        .global-attendance-print-table thead { display: table-header-group !important; }
        .global-attendance-print-table tr { break-inside: avoid !important; page-break-inside: avoid !important; }
        .global-attendance-print-center { text-align: center; }
        .global-attendance-print-table, .global-attendance-print-table * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        .global-attendance-print-status { display: inline-block; border: 0.35mm solid #94a3b8; border-radius: 999px; padding: 1.2mm 3mm; font-weight: 800; white-space: nowrap; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        ${attendanceStatusPrintCss}
        .global-attendance-print-summary { display: flex; flex-wrap: nowrap; align-items: center; justify-content: space-between; direction: rtl; gap: 1mm; width: 100%; margin-top: 4mm; padding: 2.5mm 0.5mm 0; border-top: 0.5mm solid #111; font-size: 7pt; line-height: 1.2; break-inside: avoid; page-break-inside: avoid; }
        .global-attendance-print-summary-item { display: inline-flex; flex: 1 1 0; min-width: 0; align-items: center; justify-content: center; gap: 0.8mm; white-space: nowrap; font-weight: 800; }
        .global-attendance-print-summary-item svg { display: block; flex: 0 0 3.5mm; width: 3.5mm !important; height: 3.5mm !important; stroke-width: 2.1; }
        .global-attendance-print-summary-label { color: #334155 !important; font-weight: 700; }
        .global-attendance-print-summary-value { color: inherit !important; font-size: 7.4pt; font-weight: 900; }
        .global-attendance-print-summary-total { color: #334155 !important; }
        .global-attendance-print-summary-present { color: #15803d !important; }
        .global-attendance-print-summary-absent { color: #dc2626 !important; }
        .global-attendance-print-summary-leave { color: #2563eb !important; }
        .global-attendance-print-summary-permission { color: #0284c7 !important; }
        .global-attendance-print-summary-escaped { color: #7f1d1d !important; }
        .global-attendance-print-summary-late { color: #d97706 !important; }
        .global-attendance-print-summary-item, .global-attendance-print-summary-item svg { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
      }
    `}</style>
        {report && (
          <div className="global-attendance-print service-report" dir="rtl">
            <header className="global-attendance-print-header">
              {(() => {
                const session = getManagerSession();
                const issuerName =
                  session?.name ||
                  (session?.role === "owner"
                    ? reportSettings.ownerName
                    : session?.role === "manager"
                      ? reportSettings.managerName
                      : "") ||
                  "غير محدد";
                const qrValue = JSON.stringify({
                  extractedBy: issuerName,
                  reportDate: report.from,
                });
                return (
                  <div className="global-attendance-print-qr">
                    <QRCodeSVG
                      value={qrValue}
                      size={72}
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
                {report.days === 1
                  ? formatDailyReportTitle(report.from)
                  : `سجل الحضور والانصراف للفترة من ${report.from} إلى ${report.to}`}
              </div>
            </header>

            {printGroups.map((group, index) => (
              <section key={group.id} className="global-attendance-print-site" dir="rtl">
                <div className="global-attendance-print-site-title">
                  <MapPin
                    aria-hidden="true"
                    style={{ color: getPrintSitePinColor(group.color, group.id) }}
                  />
                  <span>موقع العمل: {group.name}</span>
                </div>
                <table className="global-attendance-print-table">
                  <thead>
                    <tr>
                      <th>ت</th><th>اسم الموظف</th><th>الاختصاص</th><th>الحالة</th>
                      <th>الحضور</th><th>الانصراف</th>
                      {report.days > 1 && <th>التاريخ</th>}
                      <th>ملاحظات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {group.rows.map((r, index) => {
                      const displayStatus = reportStatus(r);
                      const statusClass = displayStatus.toLowerCase().replace(/_/g, "-");
                      const employee = employees.find(
                        (item) => String(item.id) === String(r.employeeId),
                      );
                      const specialtyHistoryQuality =
                        r.specialtyHistoryQuality ||
                        r.assignmentHistoryQuality ||
                        "unverified";
                      const specialtySource =
                        specialtyHistoryQuality === "unverified"
                          ? []
                          : specialtyHistoryQuality === "current-day"
                            ? employee?.specialties || []
                            : r.specialties || [];
                      const specialty = specialtySource
                        .map((item) => String(item).trim())
                        .find((item) => item && item.toLocaleLowerCase() !== "general") ||
                        (specialtyHistoryQuality === "unverified"
                          ? "غير موثق تاريخياً"
                          : "غير محدد");
                      return (
                        <tr key={`${r.attendanceDay}-${r.employeeId}`}>
                          <td className="global-attendance-print-center">{index + 1}</td>
                          <td><strong>{r.employeeName}</strong></td>
                          <td>{specialty}</td>
                          <td className="global-attendance-print-center">
                            <span className={`global-attendance-print-status global-attendance-print-status-${statusClass}`}>
                              {labels[displayStatus] || displayStatus}
                            </span>
                          </td>
                          <td className="global-attendance-print-center global-attendance-print-time">
                            {r.checkInAt
                              ? new Date(r.checkInAt).toLocaleTimeString("ar", {
                                  timeZone: getSystemTimeZone(), hour: "2-digit", minute: "2-digit",
                                })
                              : "—"}
                          </td>
                          <td className="global-attendance-print-center global-attendance-print-time">
                            {r.checkOutAt
                              ? new Date(r.checkOutAt).toLocaleTimeString("ar", {
                                  timeZone: getSystemTimeZone(), hour: "2-digit", minute: "2-digit",
                                })
                              : "—"}
                          </td>
                          {report.days > 1 && (
                            <td className="global-attendance-print-center">
                              {new Date(`${r.attendanceDay}T12:00:00`).toLocaleDateString("ar", {
                                timeZone: getSystemTimeZone(), day: "2-digit", month: "2-digit", year: "numeric",
                              })}
                            </td>
                          )}
                          <td className="global-attendance-print-notes">{dailyPrintNote(r)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </section>
            ))}
            <div className="global-attendance-print-summary" aria-label="ملخص إحصائيات الحضور">
              <PrintSummaryItem label="إجمالي الموظفين" value={report.summary.employees} icon={Users} tone="total" />
              <PrintSummaryItem label="الحضور" value={report.summary.present + report.summary.late} icon={UserCheck} tone="present" />
              <PrintSummaryItem label="الغياب" value={report.summary.absent} icon={UserX} tone="absent" />
              <PrintSummaryItem label="الإجازة" value={report.summary.leave} icon={CalendarCheck} tone="leave" />
              <PrintSummaryItem label="الإذن" value={report.summary.permission} icon={ClipboardCheck} tone="permission" />
              <PrintSummaryItem label="الهروب" value={report.summary.escaped} icon={Footprints} tone="escaped" />
              <PrintSummaryItem label="المتأخرون" value={report.summary.late} icon={ClockAlert} tone="late" />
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

        {report && <AttendanceDataQualityNotice rows={rows} />}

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
                              stroke="hsl(var(--border))"
                              strokeDasharray="3 3"
                            />
                            <XAxis
                              dataKey="attendanceDay"
                              tickFormatter={formatChartDate}
                              tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                              axisLine={false}
                              tickLine={false}
                              minTickGap={16}
                            />
                            <YAxis
                              yAxisId="count"
                              allowDecimals={false}
                              tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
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
                              tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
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
                              stroke="hsl(var(--border))"
                              strokeDasharray="3 3"
                            />
                            <XAxis
                              type="number"
                              allowDecimals={false}
                              tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              type="category"
                              dataKey="name"
                              width={98}
                              tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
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
                              stroke="hsl(var(--border))"
                              strokeDasharray="3 3"
                            />
                            <XAxis
                              dataKey="attendanceDay"
                              tickFormatter={formatChartDate}
                              tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                              axisLine={false}
                              tickLine={false}
                              minTickGap={16}
                            />
                            <YAxis
                              tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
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
                              stroke="hsl(var(--border))"
                              strokeDasharray="3 3"
                            />
                            <XAxis
                              type="number"
                              allowDecimals={false}
                              tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              type="category"
                              dataKey="name"
                              width={150}
                              tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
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
                                fill="hsl(var(--muted-foreground))"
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
                                className="attendance-status-badge inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold" style={getAttendanceStatusStyle(reportStatus(row))}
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
                    <div className="mt-1 text-xs text-muted-foreground">
                      المسمى الوظيفي:{" "}
                      {detail.fact.jobRoleHistoryQuality === "unverified"
                        ? "غير موثق للفترة"
                        : detail.fact.jobRole || "—"}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      المؤسسة:{" "}
                      {detail.fact.organizationHistoryQuality === "unverified"
                        ? "غير موثقة للفترة"
                        : detail.fact.organizationName || "—"}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      الفرع:{" "}
                      {detail.fact.branchHistoryQuality === "unverified"
                        ? "غير موثق للفترة"
                        : detail.fact.branchName || "—"}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      القسم:{" "}
                      {detail.fact.departmentHistoryQuality === "unverified"
                        ? "غير موثق للفترة"
                        : detail.fact.departmentName || "—"}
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
                        className="attendance-status-badge inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold" style={getAttendanceStatusStyle(reportStatus(detail.fact))}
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
