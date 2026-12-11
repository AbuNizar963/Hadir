import { useEffect, useMemo, useState } from "react";
import ManagerLayout from "@/components/layout/ManagerLayout";
import { getEmployees, getSettings } from "@/lib/storage";
import {
  getBackendAudit,
  getBackendEmployees,
  getBackendRequests,
  getBackendSettings,
  getBackendDailyRoster,
} from "@/lib/backend";
import { generateProfessionalReportPdf } from "@/lib/professionalPdf";
import { getDailyStatus, type DailyStatusRow } from "@/lib/dailyStatus";
import { getEmployeeWorkPeriod } from "@/lib/schedule";
import {
  formatDate,
  formatDurationMinutes,
  formatTime,
  minutesBetween,
  todayKey,
} from "@/lib/utils";
import {
  FileSpreadsheet,
  FileText,
  Database,
  Loader2,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  UserX,
  LogOut,
  BarChart3,
  Printer,
  Share2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { downloadCSV, type CsvCell } from "@/lib/csv";
import { downloadProfessionalAttendanceReport } from "@/lib/professionalReportExport";
import type { Employee } from "@/types";

import { getSystemTimeZone } from "@/lib/systemTimezone";
type Mode = "daily" | "monthly" | "annual";
type Status =
  | "present"
  | "checkout_on_time"
  | "late"
  | "early_leave"
  | "absent"
  | "permission"
  | "leave"
  | "off"
  | "not_started";
type Audit = {
  id?: string | number;
  employeeId?: string;
  action?: string;
  result?: string;
  timestamp?: string;
  jobNumber?: string;
  actorName?: string;
  employeeName?: string;
};
type RequestRow = {
  employeeId?: string;
  type?: string;
  reason?: string;
  status?: string;
  createdAt?: string;
  startDate?: string | null;
  endDate?: string | null;
};
type DayRow = {
  date: string;
  day: string;
  status: Status;
  checkIn: string;
  checkOut: string;
  worked: number;
  late: number;
  early: number;
  detail: string;
};
type Summary = {
  employee: Employee;
  workDays: number;
  present: number;
  absent: number;
  early: number;
  late: number;
  open: number;
  permission: number;
  leave: number;
  off: number;
  worked: number;
  lateMinutes: number;
  earlyMinutes: number;
};
type ServiceRow = {
  employee: Employee;
  specialty: string;
  status: Status;
  checkIn: string;
  checkOut: string;
  note: string;
};

const days = [
  "الأحد",
  "الاثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
];
const labels: Record<Status, string> = {
  present: "حاضر",
  checkout_on_time: "انصرف في الموعد",
  late: "حضور متأخر",
  early_leave: "انصرف قبل الموعد",
  absent: "غائب",
  permission: "استئذان معتمد",
  leave: "إجازة معتمدة",
  off: "يوم راحة/عطلة",
  not_started: "لم يحِن موعد الدوام",
};
const cls: Record<Status, string> = {
  present: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  checkout_on_time: "bg-teal-500/15 text-teal-700 dark:text-teal-300",
  late: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  early_leave: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  absent: "bg-red-500/15 text-red-700 dark:text-red-300",
  permission: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  leave: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  off: "bg-secondary text-muted-foreground",
  not_started: "bg-secondary text-muted-foreground",
};

function key(v: string | Date) {
  const d = typeof v === "string" ? new Date(v) : v;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function dateOf(v: string) {
  const [y, m, d] = v.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}
function damascusTodayKey() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: getSystemTimeZone(),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
function todayLocal() {
  return dateOf(damascusTodayKey());
}
function range(mode: Mode, p: string) {
  const today = todayLocal();
  if (mode === "daily") {
    const d = dateOf(p);
    return d <= today ? [d] : [];
  }
  if (mode === "monthly") {
    const [y, m] = p.split("-").map(Number);
    const last = new Date(y, m, 0).getDate();
    return Array.from(
      { length: last },
      (_, i) => new Date(y, m - 1, i + 1, 12),
    ).filter((d) => d <= today);
  }
  const y = Number(p),
    r: Date[] = [];
  for (let m = 0; m < 12; m++)
    for (let d = 1; d <= new Date(y, m + 1, 0).getDate(); d++) {
      const date = new Date(y, m, d, 12);
      if (date <= today) r.push(date);
    }
  return r;
}
function datesForEmployee(employee: Employee, dates: Date[]) {
  const rawStart = String(employee.createdAt || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rawStart)) return dates;
  const start = dateOf(rawStart);
  return dates.filter((d) => d >= start);
}
function auditIndex(a: Audit[]) {
  const m = new Map<string, { in?: Audit; out?: Audit }>();
  for (const x of a) {
    if (
      x.result !== "success" ||
      !x.employeeId ||
      !x.timestamp ||
      (x.action !== "check-in" && x.action !== "check-out")
    )
      continue;
    const k = `${x.employeeId}|${key(x.timestamp)}`,
      c = m.get(k) || {};
    if (
      x.action === "check-in" &&
      (!c.in || new Date(x.timestamp) < new Date(c.in.timestamp!))
    )
      c.in = x;
    if (
      x.action === "check-out" &&
      (!c.out || new Date(x.timestamp) > new Date(c.out.timestamp!))
    )
      c.out = x;
    m.set(k, c);
  }
  return m;
}
function approvedRequestFor(
  requests: RequestRow[],
  employeeId: string,
  date: string,
) {
  return requests.find((r) => {
    if (String(r.employeeId || "") !== String(employeeId)) return false;
    if (r.status !== "approved" && r.status !== "confirmed") return false;
    const start = String(r.startDate || r.createdAt || "").slice(0, 10);
    const end = String(r.endDate || start).slice(0, 10);
    return !!start && date >= start && date <= end;
  });
}
function requestText(requests: RequestRow[], employeeId: string, date: string) {
  const r = approvedRequestFor(requests, employeeId, date);
  if (!r) return "";
  const label =
    r.type === "leave"
      ? "إجازة"
      : r.type === "permission"
        ? "استئذان"
        : "انصراف مبكر";
  const reason = String(r.reason || "").trim();
  return `${label}${reason ? ` — ${reason}` : ""}`;
}
function dailyStatusFor(row: DailyStatusRow | undefined): Status | null {
  if (!row) return null;
  switch (row.status) {
    case "PRESENT":
      return "present";
    case "LATE":
      return "late";
    case "ABSENT":
      return "absent";
    case "REST":
      return "off";
    case "LEAVE":
      return "leave";
    case "PERMISSION":
      return "permission";
    case "NOT_STARTED":
      return "not_started";
    default:
      return null;
  }
}

function calculateDetails(
  employee: Employee,
  dates: Date[],
  index: Map<string, { in?: Audit; out?: Audit }>,
  settings: ReturnType<typeof getSettings>,
  requests: RequestRow[],
  dailyStatus?: Map<string, DailyStatusRow>,
): DayRow[] {
  const detail: DayRow[] = [];
  for (const d of dates) {
    const w = getEmployeeWorkPeriod(employee, d),
      k = key(d),
      req = approvedRequestFor(requests, employee.id, k),
      dailyRow = dailyStatus?.get(employee.id),
      serverStatus = dailyStatusFor(dailyRow),
      attendanceForDay = index.get(`${employee.id}|${k}`),
      cinValue = attendanceForDay?.in?.timestamp || dailyRow?.checkInAt || null,
      coutValue =
        attendanceForDay?.out?.timestamp || dailyRow?.checkOutAt || null;
    if (!w.isWorkDay && !cinValue && !coutValue && !dailyRow) {
      detail.push({
        date: k,
        day: days[d.getDay()],
        status: "off",
        checkIn: "—",
        checkOut: "—",
        worked: 0,
        late: 0,
        early: 0,
        detail: w.detail || "لا يوجد دوام",
      });
      continue;
    }
    if (req?.type === "leave") {
      detail.push({
        date: k,
        day: days[d.getDay()],
        status: "leave",
        checkIn: "—",
        checkOut: "—",
        worked: 0,
        late: 0,
        early: 0,
        detail: requestText(requests, employee.id, k),
      });
      continue;
    }
    if (req?.type === "permission") {
      detail.push({
        date: k,
        day: days[d.getDay()],
        status: "permission",
        checkIn: "—",
        checkOut: "—",
        worked: 0,
        late: 0,
        early: 0,
        detail: requestText(requests, employee.id, k),
      });
      continue;
    }
    const grace =
      employee.gracePeriodMinutes ?? settings.lateGraceMinutes ?? 10;
    const cin = cinValue ? new Date(cinValue) : null,
      cout = coutValue ? new Date(coutValue) : null;
    let st: Status = "absent",
      lm = 0,
      em = 0,
      wd = 0;
    if (cin) {
      lm = w.start
        ? Math.max(
            0,
            Math.round((cin.getTime() - w.start.getTime()) / 60000) - grace,
          )
        : 0;
      if (cout) {
        wd = Math.max(0, minutesBetween(cin.toISOString(), cout.toISOString()));
        em = w.end
          ? Math.max(0, Math.round((w.end.getTime() - cout.getTime()) / 60000))
          : 0;
        st = lm ? "late" : "present";
      } else {
        st = lm ? "late" : "present";
      }
    }
    if (dailyStatus && serverStatus) st = serverStatus;
    if (em > 0) st = "early_leave";
    else if (cout && st === "present") st = "checkout_on_time";
    if (!w.isWorkDay && (cin || cout)) st = "present";

    const pendingCheckout =
      !!cin && !cout && isShiftEndedForDailyReport(d, w.end ?? null);
    const detailNotes = [
      !w.isWorkDay && (cin || cout)
        ? "حضور/انصراف مسجل في يوم راحة"
        : w.detail || "يوم عمل",
      requestText(requests, employee.id, k),
      em ? "انصراف مبكر" : "",
      pendingCheckout ? "حضور دون تسجيل انصراف" : "",
    ]
      .filter(Boolean)
      .join(" · ");

    detail.push({
      date: k,
      day: days[d.getDay()],
      status: st,
      checkIn: cin ? formatTime(cin.toISOString()) : "—",
      checkOut: cout ? formatTime(cout.toISOString()) : "—",
      worked: wd,
      late: lm,
      early: em,
      detail: detailNotes,
    });
  }
  return detail;
}
function calculateSummary(
  employee: Employee,
  dates: Date[],
  index: Map<string, { in?: Audit; out?: Audit }>,
  settings: ReturnType<typeof getSettings>,
  requests: RequestRow[],
  dailyStatus?: Map<string, DailyStatusRow>,
): Summary {
  let workDays = 0,
    present = 0,
    absent = 0,
    early = 0,
    late = 0,
    open = 0,
    permission = 0,
    leave = 0,
    off = 0,
    worked = 0,
    lateMinutes = 0,
    earlyMinutes = 0;
  for (const d of dates) {
    const w = getEmployeeWorkPeriod(employee, d),
      k = key(d),
      req = approvedRequestFor(requests, employee.id, k),
      attendance = index.get(`${employee.id}|${k}`),
      dailyRow = dailyStatus?.get(employee.id),
      serverStatus = dailyStatusFor(dailyRow),
      cinValue = attendance?.in?.timestamp || dailyRow?.checkInAt || null,
      coutValue = attendance?.out?.timestamp || dailyRow?.checkOutAt || null;
    if (!w.isWorkDay && !cinValue && !coutValue && !dailyRow) {
      off++;
      continue;
    }
    workDays++;
    if (req?.type === "leave") {
      leave++;
      continue;
    }
    if (req?.type === "permission") {
      permission++;
      continue;
    }
    const grace =
      employee.gracePeriodMinutes ?? settings.lateGraceMinutes ?? 10;
    const cin = cinValue ? new Date(cinValue) : null,
      cout = coutValue ? new Date(coutValue) : null;
    if (serverStatus === "not_started") continue;
    if (serverStatus === "off") {
      off++;
      continue;
    }
    if (serverStatus === "leave") {
      leave++;
      continue;
    }
    if (serverStatus === "permission") {
      permission++;
      continue;
    }
    if (serverStatus === "absent") {
      absent++;
      continue;
    }
    if (!cin) {
      if (cout) {
        present++;
        continue;
      }
      absent++;
      continue;
    }
    const lm = w.start
      ? Math.max(
          0,
          Math.round((cin.getTime() - w.start.getTime()) / 60000) - grace,
        )
      : 0;
    lateMinutes += lm;
    if (!cout) {
      if (isShiftEndedForDailyReport(d, w.end ?? null)) open++;
      if (serverStatus === "late" || lm > 0) late++;
      else present++;
      continue;
    }
    const wd = Math.max(
      0,
      minutesBetween(cin.toISOString(), cout.toISOString()),
    );
    worked += wd;
    const em = w.end
      ? Math.max(0, Math.round((w.end.getTime() - cout.getTime()) / 60000))
      : 0;
    earlyMinutes += em;
    if (serverStatus === "late") late++;
    else if (em) early++;
    else if (serverStatus === "present") present++;
    else if (lm) late++;
    else present++;
  }
  return {
    employee,
    workDays,
    present,
    absent,
    early,
    late,
    open,
    permission,
    leave,
    off,
    worked,
    lateMinutes,
    earlyMinutes,
  };
}
function specialtyOf(e: Employee) {
  return (
    (e.specialties || []).map((x) => String(x).trim()).filter(Boolean)[0] ||
    "غير محدد"
  );
}
function isShiftEndedForDailyReport(date: Date, end: Date | null) {
  const reportDay = key(date);
  const currentDay = todayKey();

  if (reportDay < currentDay) return true;
  if (reportDay > currentDay) return false;
  return !!end && Date.now() >= end.getTime();
}

function serviceRows(
  summaries: Summary[],
  dates: Date[],
  index: Map<string, { in?: Audit; out?: Audit }>,
  settings: ReturnType<typeof getSettings>,
  requests: RequestRow[],
  dailyStatus?: Map<string, DailyStatusRow>,
) {
  return summaries.map((s) => {
    const reportDates = datesForEmployee(s.employee, dates);
    const d = calculateDetails(
      s.employee,
      reportDates,
      index,
      settings,
      requests,
      dailyStatus,
    )[0];

    if (!d) {
      return {
        employee: s.employee,
        specialty: specialtyOf(s.employee),
        status: "absent" as Status,
        checkIn: "—",
        checkOut: "—",
        note: "",
      };
    }

    return {
      employee: s.employee,
      specialty: specialtyOf(s.employee),
      status: d.status,
      checkIn: d.checkIn,
      checkOut: d.checkOut,
      note: d.detail,
    };
  });
}

export default function ManagerReports() {
  const damascusToday = damascusTodayKey();
  const [mode, setMode] = useState<Mode>("monthly"),
    [date, setDate] = useState(damascusToday),
    [month, setMonth] = useState(damascusToday.slice(0, 7)),
    [year, setYear] = useState(damascusToday.slice(0, 4));
  const [sharingPdf, setSharingPdf] = useState(false);
  const [readyPdf, setReadyPdf] = useState<File | null>(null);
  const [employees, setEmployees] = useState<Employee[]>(getEmployees()),
    [audit, setAudit] = useState<Audit[]>([]),
    [requests, setRequests] = useState<RequestRow[]>([]),
    [dailyStatus, setDailyStatus] = useState<DailyStatusRow[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<string | null>(null),
    [expanded, setExpanded] = useState<string | null>(null);
  const [reportSettings, setReportSettings] = useState(() => getSettings());
  const settings = reportSettings;
  useEffect(() => {
    let alive = true;
    const loadReportSettings = async () => {
      try {
        const remote = await getBackendSettings();
        if (!alive || !remote) return;
        setReportSettings((current) => ({
          ...current,
          ...remote,
          adminAccounts: Array.isArray(remote.adminAccounts)
            ? remote.adminAccounts
            : current.adminAccounts,
        }));
      } catch (error) {
        console.warn("تعذر تحميل إعدادات التقرير من D1:", error);
      }
    };
    void loadReportSettings();
    const onSettingsChanged = () => {
      setReportSettings(getSettings());
      void loadReportSettings();
    };
    window.addEventListener("hadir:cloud-data-changed", onSettingsChanged);
    window.addEventListener("hadir:d1-view-changed", onSettingsChanged);
    return () => {
      alive = false;
      window.removeEventListener("hadir:cloud-data-changed", onSettingsChanged);
      window.removeEventListener("hadir:d1-view-changed", onSettingsChanged);
    };
  }, []);
  const refreshDailyReportSnapshot = async () => {
    setLoading(true);
    setError(null);
    try {
      const [
        freshEmployeesRaw,
        freshAuditRaw,
        freshRequestsRaw,
        freshDailyRaw,
      ] = await Promise.all([
        getBackendEmployees(),
        getBackendAudit(2000),
        getBackendRequests("admin"),
        getDailyStatus(date),
      ]);
      if (!Array.isArray(freshEmployeesRaw))
        throw new Error("تعذر تحديث قائمة الموظفين من D1");
      if (!Array.isArray(freshAuditRaw))
        throw new Error("تعذر تحديث سجلات الحضور من D1");
      if (!Array.isArray(freshRequestsRaw))
        throw new Error("تعذر تحديث الطلبات من D1");
      if (!freshDailyRaw || !Array.isArray(freshDailyRaw.employees))
        throw new Error("تعذر إعادة احتساب الحالة اليومية من D1");
      const freshEmployees = freshEmployeesRaw as Employee[];
      const freshAudit = freshAuditRaw as Audit[];
      const freshRequests = freshRequestsRaw as RequestRow[];
      const freshDailyStatus = freshDailyRaw.employees as DailyStatusRow[];
      const freshIndex = auditIndex(freshAudit);
      const freshDailyStatusMap = new Map(
        freshDailyStatus.map((row) => [row.employeeId, row]),
      );
      const freshCalculated = freshEmployees.map((employee) => {
        const employeeDates = datesForEmployee(employee, dates);
        return calculateSummary(
          employee,
          employeeDates,
          freshIndex,
          settings,
          freshRequests,
          freshDailyStatusMap,
        );
      });
      const freshSummaries = freshCalculated.filter((s) =>
        freshDailyStatusMap.has(s.employee.id),
      );
      setEmployees(freshEmployees);
      setAudit(freshAudit);
      setRequests(freshRequests);
      setDailyStatus(freshDailyStatus);
      setLoading(false);
      return {
        summaries: freshSummaries,
        index: freshIndex,
        requests: freshRequests,
        dailyStatusMap: freshDailyStatusMap,
      };
    } catch (cause) {
      setLoading(false);
      const message =
        cause instanceof Error ? cause.message : "فشل تحديث بيانات التقرير";
      setError(message);
      return null;
    }
  };
  useEffect(() => {
    let stop = false;
    let refreshTimer: number | undefined;
    const load = async () => {
      setLoading(true);
      setError(null);
      setDailyStatus([]);
      const e: string[] = [];
      try {
        const x = await getBackendEmployees();
        if (!stop && Array.isArray(x)) setEmployees(x);
      } catch (x) {
        e.push(`الموظفون: ${x instanceof Error ? x.message : "فشل الجلب"}`);
      }
      try {
        const x = await getBackendAudit(2000);
        if (!stop && Array.isArray(x)) setAudit(x as Audit[]);
      } catch (x) {
        e.push(`الحضور: ${x instanceof Error ? x.message : "فشل الجلب"}`);
      }
      try {
        const x = await getBackendRequests("admin");
        if (!stop && Array.isArray(x)) setRequests(x as RequestRow[]);
      } catch (x) {
        e.push(`الطلبات: ${x instanceof Error ? x.message : "فشل الجلب"}`);
      }
      try {
        const x = await getDailyStatus(date);
        if (!stop && Array.isArray(x.employees)) setDailyStatus(x.employees);
      } catch (x) {
        e.push(
          `الحالة اليومية: ${x instanceof Error ? x.message : "فشل الجلب"}`,
        );
      }
      if (!stop) {
        setLoading(false);
        if (e.length) setError(e.join(" · "));
      }
    };
    const scheduleRefresh = () => {
      if (stop || document.visibilityState !== "visible") return;
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        void load();
      }, 300);
    };
    void load();
    const onCloudDataChanged = () => scheduleRefresh();
    const onD1ViewChanged = () => scheduleRefresh();
    const onOnline = () => scheduleRefresh();
    const onVisibility = () => {
      if (document.visibilityState === "visible") scheduleRefresh();
    };
    window.addEventListener("hadir:cloud-data-changed", onCloudDataChanged);
    window.addEventListener("hadir:d1-view-changed", onD1ViewChanged);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibility);
    const fallbackTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 300000);
    return () => {
      stop = true;
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      window.clearInterval(fallbackTimer);
      window.removeEventListener(
        "hadir:cloud-data-changed",
        onCloudDataChanged,
      );
      window.removeEventListener("hadir:d1-view-changed", onD1ViewChanged);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [date]);
  const period = mode === "daily" ? date : mode === "monthly" ? month : year;
  const dates = useMemo(() => range(mode, period), [mode, period]);
  const index = useMemo(() => auditIndex(audit), [audit]);
  const dailyStatusMap = useMemo(
    () => new Map(dailyStatus.map((row) => [row.employeeId, row])),
    [dailyStatus],
  );
  const calculatedSummaries = useMemo(
    () =>
      employees.map((employee) => {
        const employeeDates = datesForEmployee(employee, dates);
        return calculateSummary(
          employee,
          employeeDates,
          index,
          settings,
          requests,
          mode === "daily" ? dailyStatusMap : undefined,
        );
      }),
    [employees, dates, index, settings, requests, mode, dailyStatusMap],
  );
  const summaries = useMemo(
    () =>
      mode === "daily"
        ? calculatedSummaries.filter((s) => dailyStatusMap.has(s.employee.id))
        : calculatedSummaries,
    [calculatedSummaries, mode, dailyStatusMap],
  );
  const expandedEmployee = useMemo(
    () =>
      expanded
        ? summaries.find((s) => s.employee.id === expanded)?.employee
        : null,
    [expanded, summaries],
  );
  const expandedDays = useMemo(
    () =>
      expandedEmployee
        ? calculateDetails(
            expandedEmployee,
            datesForEmployee(expandedEmployee, dates),
            index,
            settings,
            requests,
            mode === "daily" ? dailyStatusMap : undefined,
          )
        : [],
    [expandedEmployee, dates, index, settings, requests, mode, dailyStatusMap],
  );
  const total = useMemo(
    () =>
      summaries.reduce(
        (a, s) => ({
          present: a.present + s.present,
          absent: a.absent + s.absent,
          early: a.early + s.early,
          late: a.late + s.late,
          open: a.open + s.open,
          permission: a.permission + s.permission,
          leave: a.leave + s.leave,
          off: a.off + s.off,
        }),
        {
          present: 0,
          absent: 0,
          early: 0,
          late: 0,
          open: 0,
          permission: 0,
          leave: 0,
          off: 0,
        },
      ),
    [summaries],
  );
  const chartData = [
      { label: "حاضر", value: total.present },
      { label: "غائب", value: total.absent },
      { label: "استئذان معتمد", value: total.permission },
      { label: "إجازة معتمدة", value: total.leave },
      { label: "انصراف مبكر", value: total.early },
      { label: "حضور متأخر", value: total.late },
      { label: "حضور دون تسجيل انصراف", value: total.open },
    ],
    max = Math.max(1, ...chartData.map((x) => x.value));
  const dailyServiceRows = useMemo(
    () =>
      mode === "daily"
        ? serviceRows(
            summaries,
            dates,
            index,
            settings,
            requests,
            dailyStatusMap,
          )
        : [],
    [mode, summaries, dates, index, settings, requests, dailyStatusMap],
  );
  const groups = useMemo(() => {
    const map = new Map<string, ServiceRow[]>();
    for (const row of dailyServiceRows) {
      const list = map.get(row.specialty) || [];
      list.push(row);
      map.set(row.specialty, list);
    }
    const grouped = Array.from(map.entries()).map(([name, rows]) => ({
      name,
      rows,
    }));
    const specialtyOrder = (settings.specialties || [])
      .map((x) => String(x).trim())
      .filter(Boolean);
    const rank = new Map(specialtyOrder.map((name, index) => [name, index]));
    return grouped.sort((a, b) => {
      const ai = rank.get(a.name),
        bi = rank.get(b.name);
      if (ai !== undefined && bi !== undefined) return ai - bi;
      if (ai !== undefined) return -1;
      if (bi !== undefined) return 1;
      return 0;
    });
  }, [dailyServiceRows, settings.specialties]);
  const groupColumns = useMemo(() => {
    const out: { name: string; rows: ServiceRow[] }[][] = [];
    for (let i = 0; i < groups.length; i += 2)
      out.push(
        [groups[i], groups[i + 1]].filter(Boolean) as {
          name: string;
          rows: ServiceRow[];
        }[],
      );
    return out;
  }, [groups]);
  const exportCsv = async () => {
    let reportSummaries = summaries;
    let reportIndex = index;
    let reportRequests = requests;
    let reportDailyStatusMap = dailyStatusMap;
    if (mode === "daily") {
      const fresh = await refreshDailyReportSnapshot();
      if (!fresh) return;
      reportSummaries = fresh.summaries;
      reportIndex = fresh.index;
      reportRequests = fresh.requests;
      reportDailyStatusMap = fresh.dailyStatusMap;
    }
    const h = [
        "اسم الشركة",
        "الاختصاص",
        "الموظف",
        "الرقم الوظيفي",
        "التاريخ",
        "اليوم",
        "الحالة",
        "وقت الحضور",
        "وقت الانصراف",
        "مدة العمل",
        "دقائق التأخر",
        "دقائق الانصراف المبكر",
        "تفصيل اليوم",
      ],
      d = reportSummaries.flatMap((s) =>
        calculateDetails(
          s.employee,
          datesForEmployee(s.employee, dates),
          reportIndex,
          settings,
          reportRequests,
          mode === "daily" ? reportDailyStatusMap : undefined,
        ).map(
          (day) =>
            [
              String(settings.brandName || "HADIR").trim() || "HADIR",
              specialtyOf(s.employee),
              s.employee.name,
              s.employee.jobNumber,
              day.date,
              day.day,
              labels[day.status],
              day.checkIn,
              day.checkOut,
              formatDurationMinutes(day.worked),
              day.late,
              day.early,
              day.detail,
            ] as CsvCell[],
        ),
      );
    downloadCSV("Hadir-" + mode + "-" + period + "-attendance", h, d);
  };
  const exportExcel = async () => {
    let reportSummaries = summaries;
    let reportIndex = index;
    let reportRequests = requests;
    let reportDailyStatusMap = dailyStatusMap;
    if (mode === "daily") {
      const fresh = await refreshDailyReportSnapshot();
      if (!fresh) return;
      reportSummaries = fresh.summaries;
      reportIndex = fresh.index;
      reportRequests = fresh.requests;
      reportDailyStatusMap = fresh.dailyStatusMap;
    }
    const sourceRows = reportSummaries.map((s) => ({
      employee: s.employee,
      specialty: specialtyOf(s.employee),
    }));
    const dailyRows = sourceRows.flatMap((row) => {
      const employee = row.employee,
        details = calculateDetails(
          employee,
          datesForEmployee(employee, dates),
          reportIndex,
          settings,
          reportRequests,
          mode === "daily" ? reportDailyStatusMap : undefined,
        );
      return details.map((day) => ({
        employee: employee.name,
        jobNumber: employee.jobNumber,
        specialty: specialtyOf(employee),
        date: day.date,
        day: day.day,
        status: labels[day.status],
        checkIn: day.checkIn,
        checkOut: day.checkOut,
        worked: formatDurationMinutes(day.worked),
        late: day.late,
        early: day.early,
        detail: day.detail,
      }));
    });
    const absenceRows = dailyRows.filter((row) => row.status === "غياب");
    const reportTotal = reportSummaries.reduce(
      (a, s) => ({
        present: a.present + s.present,
        absent: a.absent + s.absent,
        early: a.early + s.early,
        late: a.late + s.late,
        open: a.open + s.open,
        permission: a.permission + s.permission,
        leave: a.leave + s.leave,
        off: a.off + s.off,
      }),
      {
        present: 0,
        absent: 0,
        early: 0,
        late: 0,
        open: 0,
        permission: 0,
        leave: 0,
        off: 0,
      },
    );
    const reportChartData = [
      { label: "حاضر", value: reportTotal.present },
      { label: "غياب", value: reportTotal.absent },
      { label: "استئذان", value: reportTotal.permission },
      { label: "إجازة", value: reportTotal.leave },
      { label: "انصراف مبكر", value: reportTotal.early },
      { label: "تأخر", value: reportTotal.late },
      { label: "حضور دون تسجيل انصراف", value: reportTotal.open },
    ];
    downloadProfessionalAttendanceReport({
      mode,
      period,
      generatedAt: new Date().toLocaleString("ar-EG"),
      summaries: reportSummaries,
      dailyRows,
      absenceRows,
      chartData: reportChartData,
    });
  };
  const sharePdf = async () => {
    if (mode !== "daily" || !summaries.length) return;

    // Web Share must be invoked directly from a user gesture. The PDF itself
    // is generated asynchronously, so the first click prepares it and the
    // button becomes a second, explicit user gesture for the native share UI.
    if (readyPdf) {
      const shareData = { files: [readyPdf], title: readyPdf.name };
      if (
        navigator.share &&
        (!navigator.canShare || navigator.canShare({ files: [readyPdf] }))
      ) {
        try {
          await navigator.share(shareData);
        } catch (error) {
          if ((error as DOMException)?.name !== "AbortError") {
            console.error("تعذر مشاركة PDF:", error);
            window.alert(
              error instanceof Error ? error.message : "تعذر مشاركة ملف PDF",
            );
          }
        }
      } else {
        const url = URL.createObjectURL(readyPdf);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = readyPdf.name;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      return;
    }

    const report = document.querySelector<HTMLElement>(".service-report");
    if (!report) {
      window.alert("تعذر العثور على محتوى التقرير");
      return;
    }

    try {
      setSharingPdf(true);
      setReadyPdf(null);
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );

      const clone = report.cloneNode(true) as HTMLElement;
      clone
        .querySelectorAll<HTMLElement>("[data-hadir-pdf-exclude]")
        .forEach((node) => node.remove());

      const stylesheetLinks = Array.from(
        document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
      )
        .map((link) => link.href)
        .filter(Boolean)
        .map(
          (href) =>
            '<link rel="stylesheet" href="' +
            href.replace(/&/g, "&amp;").replace(/"/g, "&quot;") +
            '">',
        )
        .join("");
      const inlineStyles = Array.from(document.querySelectorAll("style"))
        .map((style) => style.textContent || "")
        .join("\n");
      const printCssUrl = new URL("/report-print.css", window.location.origin)
        .href;
      const documentHtml =
        '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>سجل الحضور والغياب</title><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800&display=swap" rel="stylesheet">' +
        stylesheetLinks +
        '<link rel="stylesheet" href="' +
        printCssUrl +
        '"><style>' +
        inlineStyles +
        '</style></head><body dir="rtl"><main>' +
        clone.outerHTML +
        "</main></body></html>";

      let printCss = "";
      try {
        printCss = await fetch(printCssUrl, { cache: "no-store" }).then(
          (response) => (response.ok ? response.text() : ""),
        );
      } catch {
        // The stylesheet is already linked in the generated HTML.
      }

      const companyName =
        String(settings.brandName || "الشركة")
          .trim()
          .replace(/[\/:*?"<>|]/g, "-") || "الشركة";
      const reportDate = date;
      const reportDay = days[dateOf(reportDate).getDay()];
      const dayNumber = String(dateOf(reportDate).getDate());
      const monthNumber = String(dateOf(reportDate).getMonth() + 1);
      const yearNumber = String(dateOf(reportDate).getFullYear());
      const displayDate = dayNumber + "-" + monthNumber + "-" + yearNumber;
      const filename =
        companyName +
        " - سجل الحضور والغياب - ليوم " +
        reportDay +
        " - تاريخ " +
        displayDate +
        ".pdf";
      const blob = await generateProfessionalReportPdf(
        documentHtml,
        printCss,
        filename,
      );
      setReadyPdf(new File([blob], filename, { type: "application/pdf" }));
    } catch (error) {
      console.error("تعذر إنشاء PDF:", error);
      window.alert(
        error instanceof Error ? error.message : "تعذر تجهيز ملف PDF",
      );
    } finally {
      setSharingPdf(false);
    }
  };
  const title =
    mode === "daily"
      ? `يومي · ${formatDate(date)}`
      : mode === "monthly"
        ? `شهري · ${month}`
        : `سنوي · ${year}`;
  const printReport = async () => {
    if (mode !== "daily") {
      window.print();
      return;
    }
    const fresh = await refreshDailyReportSnapshot();
    if (!fresh) return;
    window.requestAnimationFrame(() => window.print());
  };
  const printOfficialRoster = async () => {
    const popup = window.open(
      "",
      "_blank",
      "noopener,noreferrer,width=900,height=1000",
    );
    if (!popup) {
      window.alert("اسمح بفتح النوافذ المنبثقة لطباعة الجدول.");
      return;
    }
    try {
      const roster = await getBackendDailyRoster(month);
      const assignments = roster.assignments || [];
      const settings = getSettings();
      const settingsRecord = settings as unknown as Record<string, unknown>;
      const logoUrl = String(settingsRecord.logoUrl || settingsRecord.brandLogo || "");
      const watermarkText = String(settingsRecord.watermarkText || settingsRecord.brandName || "حاضر");
      const year = Number(month.slice(0, 4));
      const monthNumber = Number(month.slice(5, 7));
      const daysInMonth = new Date(year, monthNumber, 0).getDate();
      const esc = (value: unknown) =>
        String(value ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      const pages = Array.from({ length: daysInMonth }, (_, index) => {
        const date = `${year}-${String(monthNumber).padStart(2, "0")}-${String(index + 1).padStart(2, "0")}`;
        const rows = assignments.filter((item) => item.rosterDate === date);
        const department = String(settingsRecord.departmentName || "قسم المناوبات");
        const reference = String(settingsRecord.rosterReference || "بـــــلا");
        const signature = String(settingsRecord.rosterSignature || "رئيس القسم");
        return `<section class="page">
          <div class="watermark" aria-hidden="true"><div class="watermark-text">${Array(7).fill(`<span>${esc(watermarkText)}</span>`).join("")}</div>${logoUrl ? `<img src="${esc(logoUrl)}" alt="">` : ""}</div>
          <header class="letterhead"><div class="head-grid"><div class="head-side ar"><div>الجمهورية العربية السورية</div><div>وزارة الداخلية</div><div>${esc(department)}</div></div>${logoUrl ? `<img class="header-logo" src="${esc(logoUrl)}" alt="الشعار الرسمي">` : `<div class="header-logo-placeholder"></div>`}<div class="head-side en"><div>Syrian Arab Republic</div><div>Ministry of Interior</div><div>${esc(department)}</div></div></div>
          <div class="stars-divider"><span></span><b>★ ★ ★</b><span></span></div>
          <div class="meta"><span>الرقم: ${esc(reference)}</span><span>التاريخ: ${date}</span></div>
          <h1>جدول بأسماء المناوبين في ${esc(department)}</h1></header>
          <table><thead><tr><th>الاسم الثلاثي</th><th>الصفة</th><th>رقم الهاتف</th><th>ملاحظات</th></tr></thead><tbody>
          ${rows.map((row) => `<tr><td>${esc(row.employeeName || "—")}</td><td>${esc(row.position || "مناوب")}</td><td>${esc(row.phone || "—")}</td><td>${esc(row.notes || "—")}</td></tr>`).join("") || `<tr><td colspan="4">لا يوجد مناوبون مسجلون لهذا اليوم.</td></tr>`}
          </tbody></table><footer><strong>رئيس القسم</strong><br><br>${esc(signature)}</footer></section>`;
      }).join("");
      popup.document
        .write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>جدول المناوبين ${month}</title><style>
        @page{size:A4 portrait;margin:0}*{box-sizing:border-box}body{margin:0;background:#eef2f7;color:#111827;font-family:Cairo,Arial,sans-serif}.page{position:relative;overflow:hidden;width:210mm;height:297mm;padding:13mm 14mm;display:flex;flex-direction:column;background:#fff;page-break-after:always;break-after:page}.page:last-child{page-break-after:auto}.watermark{position:absolute;inset:0;z-index:0;pointer-events:none;display:flex;align-items:center;justify-content:center;opacity:.075}.watermark img{width:105mm;height:105mm;object-fit:contain;filter:grayscale(1)}.watermark-text{position:absolute;inset:15mm;display:flex;align-content:space-around;justify-content:space-around;flex-wrap:wrap;gap:24mm 18mm;transform:rotate(-28deg);font-size:11px;color:#64748b;opacity:.7}.watermark-text span{white-space:nowrap}.letterhead,table,footer{position:relative;z-index:1}.head-grid{display:grid;grid-template-columns:1fr 28mm 1fr;align-items:center;gap:6mm;font-size:11px;font-weight:800}.head-side{line-height:1.65}.head-side.ar{text-align:right}.head-side.en{text-align:left;direction:ltr}.header-logo{width:26mm;height:26mm;object-fit:contain;margin:auto}.header-logo-placeholder{width:26mm;height:26mm}.stars-divider{display:flex;align-items:center;gap:4mm;margin:3mm 0 2mm}.stars-divider span{height:1px;flex:1;background:linear-gradient(90deg,#111827 0 50%,#16824a 50%)}.stars-divider b{color:#b91c2b;letter-spacing:1mm;font-size:12px;white-space:nowrap}.meta{display:flex;justify-content:space-between;font-size:11px;font-weight:700}.page h1{text-align:center;font-size:17px;margin:8mm 0 6mm}.page table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px}.page th,.page td{border:1px solid #334155;padding:4mm 3mm;text-align:center;vertical-align:middle;overflow-wrap:anywhere}.page th{background:#e2e8f0;font-weight:900}.page footer{margin-top:auto;text-align:left;font-size:13px;font-weight:800}@media print{body{background:#fff}.page{margin:0}}
      </style></head><body>${pages}</body></html>`);
      popup.document.close();
      popup.focus();
      window.setTimeout(() => popup.print(), 300);
    } catch (error) {
      popup.close();
      window.alert(
        error instanceof Error ? error.message : "تعذر تجهيز جدول المناوبين.",
      );
    }
  };

  return (
    <ManagerLayout
      title="التقارير"
      subtitle={title}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button onClick={exportExcel} disabled={!summaries.length}>
            <FileSpreadsheet className="ml-2 h-4 w-4" />
            Excel
          </Button>
          {mode === "daily" ? (
            <Button
              variant="outline"
              onClick={sharePdf}
              disabled={!summaries.length || sharingPdf}
              data-hadir-share="true"
            >
              <Share2 className="ml-2 h-4 w-4" />
              {sharingPdf
                ? "جاري إنشاء PDF…"
                : readyPdf
                  ? "مشاركة PDF الآن"
                  : "تجهيز PDF للمشاركة"}
            </Button>
          ) : (
            <Button
              variant="outline"
              onClick={exportCsv}
              disabled={!summaries.length}
            >
              <FileText className="ml-2 h-4 w-4" />
              CSV
            </Button>
          )}
          {mode === "daily" && (
            <Button
              variant="outline"
              onClick={printReport}
              disabled={!summaries.length}
            >
              <Printer className="ml-2 h-4 w-4" />
              طباعة الخدمة
            </Button>
          )}
          <Button variant="outline" onClick={printOfficialRoster}>
            <Printer className="ml-2 h-4 w-4" />
            جدول المناوبين الشهري
          </Button>
        </div>
      }
    >
      <div className="hud-card p-4 mb-5 space-y-4 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl bg-secondary/50 p-1 border border-border/50">
            {(["daily", "monthly", "annual"] as Mode[]).map((v) => (
              <button
                key={v}
                onClick={() => {
                  setMode(v);
                  setExpanded(null);
                }}
                className={`px-4 py-2 rounded-lg text-sm font-bold whitespace-nowrap ${mode === v ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              >
                {v === "daily" ? "يومي" : v === "monthly" ? "شهري" : "سنوي"}
              </button>
            ))}
          </div>
          {mode === "daily" && (
            <input
              aria-label="تاريخ التقرير"
              type="date"
              className="input w-auto max-w-full"
              value={date}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(e) => {
                setDate(e.target.value);
                setExpanded(null);
              }}
            />
          )}
          {mode === "monthly" && (
            <input
              aria-label="شهر التقرير"
              type="month"
              className="input w-auto max-w-full"
              value={month}
              max={new Date().toISOString().slice(0, 7)}
              onChange={(e) => {
                setMonth(e.target.value);
                setExpanded(null);
              }}
            />
          )}
          {mode === "annual" && (
            <input
              aria-label="سنة التقرير"
              type="number"
              className="input w-32 max-w-full"
              min="2000"
              max={new Date().getFullYear()}
              value={year}
              onChange={(e) => {
                setYear(e.target.value);
                setExpanded(null);
              }}
            />
          )}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
          {chartData.map((x) => (
            <div key={x.label} className="rounded-xl border p-3 min-w-0">
              <div className="text-xs text-muted-foreground truncate">
                {x.label}
              </div>
              <div className="text-2xl font-black">{x.value}</div>
            </div>
          ))}
        </div>
        <div className="rounded-2xl border bg-background/50 p-4">
          <div className="flex items-center gap-2 mb-4 font-black">
            <BarChart3 className="h-5 w-5 text-primary" />
            تحليل الحضور والمخالفات
          </div>
          <div className="space-y-3">
            {chartData.map((x) => (
              <div
                key={x.label}
                className="grid grid-cols-[minmax(95px,120px)_minmax(0,1fr)_40px] items-center gap-3 text-sm"
              >
                <span className="font-bold truncate" title={x.label}>
                  {x.label}
                </span>
                <div className="h-3 rounded-full bg-secondary overflow-hidden">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${Math.round((x.value / max) * 100)}%` }}
                  />
                </div>
                <span className="mono text-left">{x.value}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Database className="h-4 w-4 text-primary" />
          <span>مصدر التقرير: D1 — الموظفون والحضور والطلبات.</span>
          {loading && (
            <>
              <Loader2 className="h-3 w-3 animate-spin" />
              جاري القراءة من D1...
            </>
          )}
        </div>
        {error && (
          <div className="rounded-lg bg-destructive/10 border border-destructive/30 p-3 text-sm text-destructive">
            {error}
          </div>
        )}
      </div>

      {mode === "daily" ? (
        <section
          className="service-report bg-white text-black rounded-none border shadow-sm print:border-0 print:shadow-none"
          dir="rtl"
        >
          <div className="print:hidden">
            <div className="p-5 md:p-7 border-b-2 border-black/70 text-center">
              <div className="flex flex-col items-center gap-2">
                {settings.brandLogo && (
                  <img
                    src={settings.brandLogo}
                    alt="شعار الشركة"
                    className="h-14 w-auto max-w-[180px] object-contain"
                  />
                )}
                <h1 className="text-xl md:text-2xl font-black">
                  {settings.brandName || "خدمة الدوام اليومية"}
                </h1>
                <div className="text-sm font-bold">
                  خدمة الدوام اليومية · {formatDate(date)}
                </div>
              </div>
            </div>
            <div className="grid md:grid-cols-2 gap-4 p-5">
              {groupColumns.map((column, columnIndex) => (
                <div key={columnIndex} className="space-y-4">
                  {column.map((group) => (
                    <div key={group.name} className="border-2 border-black/70">
                      <div className="px-3 py-2 border-b-2 border-black/70 font-black text-center">
                        {group.name}
                      </div>
                      <div className="divide-y divide-black/20">
                        {group.rows.map((row) => (
                          <div
                            key={row.employee.id}
                            className="p-3 grid grid-cols-[minmax(0,1fr)_auto_auto] gap-3 items-center"
                          >
                            <div className="min-w-0">
                              <div className="font-black truncate">
                                {row.employee.name}
                              </div>
                              <div className="text-xs opacity-70">
                                {row.employee.jobNumber}
                              </div>
                            </div>
                            <span
                              className={`px-2 py-1 rounded-full text-xs font-black ${cls[row.status]}`}
                            >
                              {labels[row.status]}
                            </span>
                            <div className="text-xs font-bold text-left whitespace-nowrap">
                              {row.checkIn} → {row.checkOut}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
          <div className="daily-print-report" dir="rtl">
            <header className="daily-print-header">
              {settings.brandLogo && (
                <img
                  src={settings.brandLogo}
                  alt="شعار الشركة"
                  className="daily-print-logo"
                />
              )}
              <div className="daily-print-company">
                {settings.brandName || "HADIR"}
              </div>
              <div className="daily-print-title">
                سجل الحضور والانصراف ليوم {days[dateOf(date).getDay()]}{" "}
                {String(dateOf(date).getDate()).padStart(2, "0")}/
                {String(dateOf(date).getMonth() + 1).padStart(2, "0")}/
                {dateOf(date).getFullYear()}
              </div>
            </header>
            <table className="daily-print-table">
              <colgroup>
                <col className="daily-print-no" />
                <col className="daily-print-specialty" />
                <col className="daily-print-name" />
                <col className="daily-print-status" />
                <col className="daily-print-time" />
                <col className="daily-print-time" />
                <col className="daily-print-note" />
              </colgroup>
              <thead>
                <tr>
                  <th>ت</th>
                  <th>الاختصاص</th>
                  <th>اسم الموظف</th>
                  <th>الحالة</th>
                  <th>الحضور</th>
                  <th>الانصراف</th>
                  <th>ملاحظات</th>
                </tr>
              </thead>
              <tbody>
                {dailyServiceRows.map((row, i) => (
                  <tr key={row.employee.id}>
                    <td className="daily-print-center">{i + 1}</td>
                    <td>{specialtyOf(row.employee)}</td>
                    <td className="daily-print-name-cell">
                      {row.employee.name}
                    </td>
                    <td className="daily-print-center">
                      <span className={`daily-print-status ${row.status}`}>
                        {labels[row.status]}
                      </span>
                    </td>
                    <td className="daily-print-center">{row.checkIn}</td>
                    <td className="daily-print-center">{row.checkOut}</td>
                    <td>{row.note || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className="space-y-4">
          <div className="overflow-auto rounded-xl border">
            <table className="w-full text-center text-sm">
              <thead>
                <tr className="bg-secondary/50">
                  <th className="p-3">الموظف</th>
                  <th className="p-3">الاختصاص</th>
                  <th className="p-3">أيام العمل</th>
                  <th className="p-3">حاضر</th>
                  <th className="p-3">غائب</th>
                  <th className="p-3">حضور دون تسجيل انصراف</th>
                  <th className="p-3">حضور متأخر</th>
                  <th className="p-3">انصراف مبكر</th>
                  <th className="p-3">إجازة معتمدة</th>
                  <th className="p-3">استئذان معتمد</th>
                  <th className="p-3">يوم راحة مجدول</th>
                </tr>
              </thead>
              <tbody>
                {summaries.map((s) => (
                  <tr key={s.employee.id} className="border-t">
                    <td className="p-3 font-bold">
                      {s.employee.name}
                      <div className="text-xs text-muted-foreground">
                        {s.employee.jobNumber}
                      </div>
                    </td>
                    <td className="p-3">{specialtyOf(s.employee)}</td>
                    <td className="p-3 text-center">{s.workDays}</td>
                    <td className="p-3 text-center">{s.present}</td>
                    <td className="p-3 text-center">{s.absent}</td>
                    <td className="p-3 text-center">{s.open}</td>
                    <td className="p-3 text-center">{s.late}</td>
                    <td className="p-3 text-center">{s.early}</td>
                    <td className="p-3 text-center">{s.leave}</td>
                    <td className="p-3 text-center">{s.permission}</td>
                    <td className="p-3 text-center">{s.off}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="space-y-2">
            {summaries.map((s) => (
              <div key={s.employee.id} className="rounded-xl border">
                <button
                  className="w-full p-4 flex items-center justify-between text-right"
                  onClick={() =>
                    setExpanded(
                      expanded === s.employee.id ? null : s.employee.id,
                    )
                  }
                >
                  <span className="font-black">{s.employee.name}</span>
                  {expanded === s.employee.id ? <ChevronUp /> : <ChevronDown />}
                </button>
                {expanded === s.employee.id && (
                  <div className="border-t p-3 overflow-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b">
                          <th className="text-right p-2">التاريخ</th>
                          <th className="text-right p-2">اليوم</th>
                          <th className="text-right p-2">الحالة</th>
                          <th className="p-2">الحضور</th>
                          <th className="p-2">الانصراف</th>
                          <th className="p-2">العمل</th>
                          <th className="p-2">التأخر</th>
                          <th className="p-2">الانصراف المبكر</th>
                          <th className="text-right p-2">التفصيل</th>
                        </tr>
                      </thead>
                      <tbody>
                        {calculateDetails(
                          s.employee,
                          datesForEmployee(s.employee, dates),
                          index,
                          settings,
                          requests,
                          undefined,
                        ).map((day) => (
                          <tr key={day.date} className="border-b">
                            <td className="p-2">{day.date}</td>
                            <td className="p-2">{day.day}</td>
                            <td className="p-2 font-bold">
                              {labels[day.status]}
                            </td>
                            <td className="p-2 text-center">{day.checkIn}</td>
                            <td className="p-2 text-center">{day.checkOut}</td>
                            <td className="p-2 text-center">
                              {formatDurationMinutes(day.worked)}
                            </td>
                            <td className="p-2 text-center">{day.late}</td>
                            <td className="p-2 text-center">{day.early}</td>
                            <td className="p-2">{day.detail}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </ManagerLayout>
  );
}
