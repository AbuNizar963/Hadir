import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  CalendarDays,
  ChartNoAxesCombined,
  Copy,
  CreditCard,
  IdCard,
  ListChecks,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { currentSession } from "@/lib/auth";
import EmployeeDigitalCard from "@/components/employee/EmployeeDigitalCard";
import LoadFailureNotice from "@/components/LoadFailureNotice";
import {
  getBackendAttendance,
  getBackendEmployeeProfile,
  createBackendHrLeaveRequest,
  getBackendRequests,
  getBackendHrLeaveBalances,
  getBackendHrLeaveRequests,
  getBackendHrLeaveTypes,
  getBackendHrLeaveAttachments,
  uploadBackendHrLeaveAttachment,
  downloadBackendHrLeaveAttachment,
  deleteBackendHrLeaveAttachment,
  getBackendSystemTimeZone,
  getBackendAssetUrl,
  updateBackendHrLeaveLifecycle,
} from "@/lib/backend";
import { formatDurationMinutes, minutesBetween } from "@/lib/utils";
import type { HrLeaveAttachment } from "@/lib/backend";
import {
  getSystemTimeZone,
  isValidSystemTimeZone,
} from "@/lib/systemTimezone";
const tabs = [
  ["card", "البطاقة", "بطاقتك الرقمية وQR", IdCard],
  ["overview", "نظرة عامة", "ملخص العمل والالتزام", ChartNoAxesCombined],
  ["calendar", "التقويم", "أيام الحضور والانصراف", CalendarDays],
  ["activity", "النشاط", "الخط الزمني للعمليات", Activity],
  ["schedule", "العمل", "المناوبة وأوقات العمل", CreditCard],
  ["requests", "الطلبات", "الإجازات والاستئذانات", ListChecks],
  ["security", "الأمان", "الحساب والملف الشخصي", ShieldCheck],
] as const;
type Tab = (typeof tabs)[number][0];
type EmployeeLoadKey =
  | "attendance"
  | "requests"
  | "leaveTypes"
  | "leaveBalances"
  | "leaveRequests"
  | "timezone";

const employeeLoadLabels: Record<EmployeeLoadKey, string> = {
  attendance: "سجل الحضور",
  requests: "طلبات الاستئذان والانصراف",
  leaveTypes: "أنواع الإجازات",
  leaveBalances: "أرصدة الإجازات",
  leaveRequests: "طلبات الإجازة",
  timezone: "المنطقة الزمنية للمؤسسة",
};

async function loadAvatarDataUrl(employeeId: string): Promise<string | null> {
  const token =
    typeof window !== "undefined"
      ? localStorage.getItem("hadir.api.token.employee") || ""
      : "";
  if (!employeeId) return null;
  try {
    const response = await fetch(
      getBackendAssetUrl(
        `/api/employees/${encodeURIComponent(employeeId)}/avatar`,
      ),
      {
        headers: token ? { authorization: `Bearer ${token}` } : {},
        credentials: "include",
        cache: "no-store",
      },
    );
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!blob.size) return null;
    return await new Promise<string | null>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => reject(new Error("تعذر قراءة صورة الموظف."));
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function zonedDateTimeToIso(date: string, time: string, timezone: string): string {
  const dateParts = date.split("-").map(Number);
  const timeParts = time.split(":").map(Number);
  if (dateParts.length !== 3 || timeParts.length < 2 || [...dateParts, ...timeParts].some((value) => !Number.isInteger(value))) {
    throw new Error("تاريخ أو وقت الإجازة غير صالح.");
  }
  const [year, month, day] = dateParts;
  const [hour, minute] = timeParts;
  const target = Date.UTC(year, month - 1, day, hour, minute, timeParts[2] || 0);
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  let instant = target;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(instant)).map((part) => [part.type, part.value]));
    const represented = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    const difference = target - represented;
    if (difference === 0) return new Date(instant).toISOString();
    instant += difference;
  }
  throw new Error("الوقت المحدد غير موجود في المنطقة الزمنية بسبب تغيير التوقيت المحلي.");
}

function zonedDateTimeParts(value: string, timezone: string) {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(formatter.formatToParts(new Date(value)).map((part) => [part.type, part.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

function dateKeyInTimeZone(value: string | Date, timezone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date(value))
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function zonedMonthStart(value: Date, timezone: string): Date {
  return new Date(`${dateKeyInTimeZone(value, timezone).slice(0, 7)}-01T00:00:00.000Z`);
}

function calendarDateKey(value: Date): string {
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, "0")}-${String(value.getUTCDate()).padStart(2, "0")}`;
}

function employeeWorkdayMinutes(employee: any): number | null {
  const start = clockTimeMinutes(employee?.workStartTime);
  const end = clockTimeMinutes(employee?.workEndTime);
  if (start === null || end === null) return null;
  const duration = end > start ? end - start : end - start + 24 * 60;
  return duration > 0 ? duration : null;
}

function clockTimeMinutes(value: unknown): number | null {
  const match = String(value || "").match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null;
}

const arTime = (v: string, timezone: string) =>
  new Date(v).toLocaleTimeString("ar-EG", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timezone,
  });
const arDate = (v: string, timezone: string) =>
  new Date(v).toLocaleDateString("ar-EG", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    timeZone: timezone,
  });

export default function EmployeeCenter() {
  const session = currentSession();
  const [employee, setEmployee] = useState<any>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [attendance, setAttendance] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<any[]>([]);
  const [leaveBalances, setLeaveBalances] = useState<any[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<any[]>([]);
  const [leaveFormOpen, setLeaveFormOpen] = useState(false);
  const [editingLeaveId, setEditingLeaveId] = useState<string | null>(null);
  const [leaveTypeId, setLeaveTypeId] = useState("");
  const [leaveStart, setLeaveStart] = useState("");
  const [leaveEnd, setLeaveEnd] = useState("");
  const [leaveStartTime, setLeaveStartTime] = useState("09:00");
  const [leaveEndTime, setLeaveEndTime] = useState("17:00");
  const [organizationTimeZone, setOrganizationTimeZone] = useState(getSystemTimeZone);
  const [leaveTimezoneLoaded, setLeaveTimezoneLoaded] = useState(false);
  const [leaveReason, setLeaveReason] = useState("");
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [leaveError, setLeaveError] = useState("");
  const [tab, setTab] = useState<Tab>("card");
  const [month, setMonth] = useState(() =>
    zonedMonthStart(new Date(), getSystemTimeZone()),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [secondaryFailures, setSecondaryFailures] = useState<EmployeeLoadKey[]>([]);
  const [retrying, setRetrying] = useState(false);
  const [retryVersion, setRetryVersion] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!session) return;
    let alive = true;
    setRetrying(true);
    (async () => {
      try {
        // Load the profile independently: attendance/requests must never hide a valid employee session.
        const profile = await getBackendEmployeeProfile();
        if (!alive) return;
        setEmployee(profile);
        setError("");
        void loadAvatarDataUrl(profile.id || session.employeeId || "").then(
          (url) => {
            if (alive) setAvatarUrl(url);
          },
        );

        const [attendanceResult, requestsResult, leaveTypesResult, leaveBalancesResult, leaveRequestsResult, timezoneResult] = await Promise.allSettled([
          getBackendAttendance(2000),
          getBackendRequests(),
          getBackendHrLeaveTypes(),
          getBackendHrLeaveBalances(profile.id || session.employeeId),
          getBackendHrLeaveRequests(profile.id || session.employeeId),
          getBackendSystemTimeZone(),
        ]);
        if (!alive) return;
        if (attendanceResult.status === "fulfilled") {
          setAttendance(
            (attendanceResult.value || []).filter(
              (x: any) => x.employeeId === session.employeeId,
            ),
          );
        }
        if (requestsResult.status === "fulfilled") {
          setRequests(
            (requestsResult.value || []).filter(
              (x: any) => x.employeeId === session.employeeId,
            ),
          );
        }
        if (leaveTypesResult.status === "fulfilled") {
          setLeaveTypes(leaveTypesResult.value || []);
          setLeaveTypeId((current) => current || String(leaveTypesResult.value?.[0]?.id || ""));
        }
        if (leaveBalancesResult.status === "fulfilled") setLeaveBalances(leaveBalancesResult.value || []);
        if (leaveRequestsResult.status === "fulfilled") setLeaveRequests(leaveRequestsResult.value || []);
        if (
          timezoneResult.status === "fulfilled" &&
          isValidSystemTimeZone(timezoneResult.value?.timezone)
        ) {
          setOrganizationTimeZone(timezoneResult.value.timezone);
          setMonth(zonedMonthStart(new Date(), timezoneResult.value.timezone));
          setLeaveTimezoneLoaded(true);
        }
        const failedSources: EmployeeLoadKey[] = [];
        if (attendanceResult.status === "rejected") failedSources.push("attendance");
        if (requestsResult.status === "rejected") failedSources.push("requests");
        if (leaveTypesResult.status === "rejected") failedSources.push("leaveTypes");
        if (leaveBalancesResult.status === "rejected") failedSources.push("leaveBalances");
        if (leaveRequestsResult.status === "rejected") failedSources.push("leaveRequests");
        if (timezoneResult.status === "rejected") failedSources.push("timezone");
        setSecondaryFailures(failedSources);
        if (failedSources.length) {
          console.warn(
            "HADIR employee secondary data load failed",
            failedSources,
          );
        }
      } catch (e) {
        if (alive)
          setError(e instanceof Error ? e.message : "تعذر تحميل مركز الموظف");
      } finally {
        if (alive) {
          setLoading(false);
          setRetrying(false);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [session, session?.employeeId, retryVersion]);

  const retrySecondaryData = () => {
    setError("");
    setSecondaryFailures([]);
    setRetrying(true);
    setRetryVersion((value) => value + 1);
  };

  const retryProfileLoad = () => {
    setError("");
    setSecondaryFailures([]);
    setLoading(true);
    setRetrying(true);
    setRetryVersion((value) => value + 1);
  };

  const submitLeave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (leaveBusy) return;
    if (!leaveTypeId || !leaveStart || !leaveEnd || !leaveReason.trim()) {
      setLeaveError("اختر نوع الإجازة والتاريخين واكتب السبب.");
      return;
    }
    if (!leaveTimezoneLoaded) {
      setLeaveError("تعذر تحديد المنطقة الزمنية للمؤسسة. حدّث الصفحة ثم حاول مجددًا.");
      return;
    }
    const selectedType = leaveTypes.find((item) => String(item.id) === leaveTypeId);
    const hourly = selectedType?.unit === "hour";
    let start: Date;
    let end: Date;
    try {
      start = new Date(zonedDateTimeToIso(leaveStart, hourly ? leaveStartTime : "00:00", organizationTimeZone));
      end = new Date(zonedDateTimeToIso(leaveEnd, hourly ? leaveEndTime : "23:59", organizationTimeZone));
    } catch (error) {
      setLeaveError(error instanceof Error ? error.message : "تعذر تحويل وقت الإجازة.");
      return;
    }
    if (end <= start) {
      setLeaveError("تاريخ النهاية يجب أن يكون بعد تاريخ البداية.");
      return;
    }
    setLeaveBusy(true);
    setLeaveError("");
    try {
      const requestedMinutes = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / 60000));
      if (editingLeaveId) {
        await updateBackendHrLeaveLifecycle({
          id: editingLeaveId,
          action: "edit",
          idempotencyKey: `employee-leave-edit-${editingLeaveId}-${Date.now()}`,
          leaveTypeId,
          startAt: start.toISOString(),
          endAt: end.toISOString(),
          reason: leaveReason.trim(),
        });
      } else {
        await createBackendHrLeaveRequest({
          leaveTypeId,
          startAt: start.toISOString(),
          endAt: end.toISOString(),
          requestedMinutes,
          reason: leaveReason.trim(),
        });
      }
      setLeaveFormOpen(false);
      setEditingLeaveId(null);
      setLeaveReason("");
      setLeaveStart("");
      setLeaveEnd("");
      const employeeId = session?.employeeId || employee?.id;
      if (!employeeId) throw new Error("جلسة الموظف غير صالحة. أعد تسجيل الدخول.");
      const refreshed = await getBackendHrLeaveRequests(employeeId);
      setLeaveRequests(refreshed || []);
    } catch (e) {
      setLeaveError(e instanceof Error ? e.message : "تعذر إرسال طلب الإجازة");
    } finally {
      setLeaveBusy(false);
    }
  };


  const editReturnedLeave = (request: any) => {
    const start = new Date(String(request.start_at || ""));
    const end = new Date(String(request.end_at || ""));
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
      setLeaveError("تعذر قراءة تواريخ الطلب المعاد للتعديل.");
      return;
    }
    setEditingLeaveId(String(request.id));
    setLeaveTypeId(String(request.leave_type_id || ""));
    const startParts = zonedDateTimeParts(start.toISOString(), organizationTimeZone);
    const endParts = zonedDateTimeParts(end.toISOString(), organizationTimeZone);
    setLeaveStart(startParts.date);
    setLeaveEnd(endParts.date);
    setLeaveStartTime(startParts.time);
    setLeaveEndTime(endParts.time);
    setLeaveReason(String(request.reason || ""));
    setLeaveError("");
    setLeaveFormOpen(true);
    setTab("requests");
  };

  const copyJobNumber = async () => {
    const value = String(employee?.jobNumber || "").trim();
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("تعذر نسخ الرقم الوظيفي.");
    }
  };

  const pairs = useMemo(() => {
    const map = new Map<string, any>();
    attendance
      .slice()
      .sort(
        (a, b) =>
          new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
      )
      .forEach((a) => {
        const day = dateKeyInTimeZone(a.timestamp, organizationTimeZone);
        const row = map.get(day) || { day, in: null, out: null };
        if (a.type === "check-in" || a.type === "in") row.in = a.timestamp;
        if (a.type === "check-out" || a.type === "out") row.out = a.timestamp;
        map.set(day, row);
      });
    return [...map.values()].sort((a, b) => b.day.localeCompare(a.day));
  }, [attendance, organizationTimeZone]);
  const stats = useMemo(() => {
    const worked = pairs.reduce(
      (n, r) =>
        n +
        (r.in ? minutesBetween(r.in, r.out || new Date().toISOString()) : 0),
      0,
    );
    const present = pairs.filter((r) => r.in).length;
    const complete = pairs.filter((r) => r.in && r.out).length;
    const scheduledStart = clockTimeMinutes(employee?.workStartTime);
    const late = pairs.filter((r) => {
      if (!r.in || scheduledStart === null) return false;
      const checkInTime = clockTimeMinutes(
        new Date(r.in).toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
          timeZone: organizationTimeZone,
        }),
      );
      return checkInTime !== null && checkInTime > scheduledStart;
    }).length;
    return {
      worked,
      present,
      complete,
      late,
      score: present
        ? Math.max(
            0,
            Math.min(
              100,
              Math.round((complete / present) * 100 - Math.min(late * 2, 20)),
            ),
          )
        : 0,
    };
  }, [pairs, employee, organizationTimeZone]);
  const days = useMemo(() => {
    const y = month.getUTCFullYear(),
      m = month.getUTCMonth(),
      count = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m, i + 1)));
  }, [month]);
  const byDay = useMemo(() => {
    const map = new Map<string, any[]>();
    attendance.forEach((a) => {
      const k = dateKeyInTimeZone(a.timestamp, organizationTimeZone);
      map.set(k, [...(map.get(k) || []), a]);
    });
    return map;
  }, [attendance, organizationTimeZone]);
  if (!session) return null;
  if (loading)
    return (
      <div className="py-16 grid place-items-center text-sm text-muted-foreground">
        جاري تجهيز مركز الموظف…
      </div>
    );
  if (error || !employee)
    return (
      <div className="py-16 text-center">
        <LoadFailureNotice
          className="mx-auto max-w-xl text-right"
          title="تعذر تحميل بيانات الموظف"
          description={error || "تعذر العثور على ملف الموظف المرتبط بالجلسة."}
          onRetry={retryProfileLoad}
          retrying={retrying || loading}
        />
        <Link className="btn-primary inline-flex mt-4" to="/employee">
          العودة
        </Link>
      </div>
    );

  return (
    <div className="space-y-5">
      <section className="hud-card overflow-hidden p-0">
        <div className="p-5 sm:p-6 border-b border-border/60 bg-gradient-to-l from-primary/10 via-background to-background">
          <div className="flex flex-wrap items-center justify-between gap-5">
            <div className="flex items-center gap-4 min-w-0">
              <div className="h-20 w-20 sm:h-24 sm:w-24 rounded-2xl overflow-hidden border border-primary/30 bg-primary/10 grid place-items-center shrink-0">
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt={employee.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="text-3xl font-black text-primary">
                    {String(employee.name || "م").charAt(0)}
                  </span>
                )}
              </div>
              <div className="min-w-0">
                <div className="text-xs text-muted-foreground">
                  بطاقة الموظف الرقمية
                </div>
                <h2 className="text-2xl sm:text-3xl font-black mt-1 truncate">
                  {employee.name}
                </h2>
                <div className="text-sm text-muted-foreground mt-1">
                  <button
                    type="button"
                    onClick={() => void copyJobNumber()}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 -mx-2 font-bold hover:bg-secondary/70 transition"
                    title="نسخ الرقم الوظيفي"
                    aria-label="نسخ الرقم الوظيفي"
                  >
                    {copied ? (
                      <span className="text-primary">تم النسخ ✓</span>
                    ) : (
                      <>
                        <span className="mono">{employee.jobNumber}</span>
                        <Copy className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 min-w-[220px]">
              <Info
                label="الحالة"
                value={
                  employee.status === "active" ? "نشط" : employee.status || "—"
                }
              />
              <Info
                label="العمل"
                value={`${employee.workStartTime || "—"} → ${employee.workEndTime || "—"}`}
              />
            </div>
          </div>
        </div>
        <div className="p-3 sm:p-4 overflow-x-auto">
          <div className="flex min-w-max gap-2">
            {tabs.map(([id, title, desc, Icon]) => (
              <button
                type="button"
                key={id}
                onClick={() => setTab(id)}
                aria-pressed={tab === id}
                title={desc}
                className={`min-w-[92px] rounded-2xl border px-3 py-2.5 text-center transition ${tab === id ? "border-primary/40 bg-primary/10 text-primary shadow-sm" : "border-border/60 hover:border-primary/30 hover:bg-secondary"}`}
              >
                <Icon className="h-5 w-5 mx-auto" />
                <div className="text-xs font-black mt-1">{title}</div>
              </button>
            ))}
          </div>
        </div>
      </section>

      {tab === "card" && (
        <EmployeeDigitalCard
          employeeId={employee.id}
          name={employee.name}
          jobNumber={employee.jobNumber}
          jobRole={employee.jobRole}
          specialties={employee.specialties}
          scheduleType={employee.scheduleType}
          locationName={employee.locationName}
          organizationName={employee.organizationName}
          branchName={employee.branchName}
          departmentName={employee.departmentName || employee.department}
          avatar={avatarUrl || employee.avatar || null}
        />
      )}

      {secondaryFailures.length > 0 && (
        <LoadFailureNotice
          title="تعذر تحميل بعض بيانات مركز الموظف"
          description={`تعذر تحميل: ${secondaryFailures.map((key) => employeeLoadLabels[key]).join("، ")}. الأقسام المتأثرة لا تؤكد أن البيانات غير موجودة.`}
          onRetry={retrySecondaryData}
          retrying={retrying}
        />
      )}

      {tab === "overview" && (
        <>
          <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Metric label="أيام الحضور" value={stats.present} />
            <Metric label="أيام مكتملة" value={stats.complete} />
            <Metric label="التأخير" value={stats.late} />
            <Metric label="الالتزام" value={`${stats.score}%`} />
          </section>
          <section className="hud-card p-5">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs text-muted-foreground">ملخص العمل</div>
                <h2 className="font-black text-lg">آخر أيام العمل</h2>
              </div>
              <span className="badge">
                {formatDurationMinutes(stats.worked)}
              </span>
            </div>
            <div className="mt-4 space-y-2">
              {pairs.slice(0, 8).map((r) => (
                <div
                  key={r.day}
                  className="rounded-2xl border border-border/60 p-3 flex items-center justify-between text-xs"
                >
                  <div>
                    <b>{r.day}</b>
                    <div className="text-muted-foreground mt-1">
                      {r.in ? arTime(r.in, organizationTimeZone) : "—"} →{" "}
                      {r.out ? arTime(r.out, organizationTimeZone) : "انصراف غير مسجل"}
                    </div>
                  </div>
                  <span className="badge">
                    {r.in && r.out ? "مكتمل" : "حضور دون تسجيل انصراف"}
                  </span>
                </div>
              ))}
              {!pairs.length &&
                (secondaryFailures.includes("attendance") ? (
                  <LoadFailureNotice
                    title="تعذر تحميل سجل الحضور"
                    description="لا يمكن اعتبار سجل الحضور فارغًا قبل نجاح التحميل."
                    onRetry={retrySecondaryData}
                    retrying={retrying}
                  />
                ) : (
                  <Empty />
                ))}
            </div>
          </section>
        </>
      )}

      {tab === "calendar" && (
        <section className="hud-card p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs text-muted-foreground">تقويم الحضور</div>
              <h2 className="font-black text-xl">
                {month.toLocaleDateString("ar-EG", {
                  month: "long",
                  year: "numeric",
                  timeZone: "UTC",
                })}
              </h2>
            </div>
            <div className="flex gap-2">
              <button
                className="btn-secondary text-xs"
                onClick={() =>
                  setMonth(
                    new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - 1, 1)),
                  )
                }
              >
                السابق
              </button>
              <button
                className="btn-secondary text-xs"
                onClick={() => setMonth(zonedMonthStart(new Date(), organizationTimeZone))}
              >
                اليوم
              </button>
              <button
                className="btn-secondary text-xs"
                onClick={() =>
                  setMonth(
                    new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1)),
                  )
                }
              >
                التالي
              </button>
            </div>
          </div>
          {secondaryFailures.includes("attendance") && (
            <LoadFailureNotice
              className="mt-5"
              title="تعذر تحميل بيانات التقويم"
              description="لا يمكن تأكيد خلو أيام الشهر من سجلات الحضور."
              onRetry={retrySecondaryData}
              retrying={retrying}
            />
          )}
          <div className="grid grid-cols-7 gap-2 mt-5">
            {["أحد", "اثن", "ثلث", "أرب", "خمي", "جمع", "سبت"].map((x) => (
              <div
                key={x}
                className="text-center text-[10px] text-muted-foreground py-2"
              >
                {x}
              </div>
            ))}
            {Array.from({ length: days[0].getUTCDay() }).map((_, i) => (
              <div key={`e${i}`} />
            ))}
            {days.map((d) => {
              const k = calendarDateKey(d),
                rows = byDay.get(k) || [],
                hasIn = rows.some(
                  (x) => x.type === "check-in" || x.type === "in",
                ),
                hasOut = rows.some(
                  (x) => x.type === "check-out" || x.type === "out",
                );
              return (
                <button
                  key={k}
                  onClick={() => setTab("activity")}
                  className={`min-h-20 rounded-xl border p-2 text-right ${hasIn && hasOut ? "bg-primary/10 border-primary/25" : hasIn ? "bg-accent/10 border-accent/25" : "border-border/50"}`}
                >
                  <div className="text-xs font-bold">{d.getUTCDate()}</div>
                  <div className="text-[9px] mt-2 text-muted-foreground">
                    {hasIn ? "حضور" : "—"}
                  </div>
                  <div className="text-[9px] text-muted-foreground">
                    {hasOut ? "انصراف" : ""}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {tab === "activity" && (
        <section className="hud-card p-5">
          <h2 className="font-black text-xl">الخط الزمني لنشاطي</h2>
          <p className="text-xs text-muted-foreground mt-1">
            آخر عمليات الحضور والانصراف.
          </p>
          <div className="mt-5 space-y-3">
            {attendance
              .slice()
              .sort(
                (a, b) =>
                  new Date(b.timestamp).getTime() -
                  new Date(a.timestamp).getTime(),
              )
              .slice(0, 40)
              .map((a) => (
                <div key={a.id} className="flex gap-3 items-center">
                  <div className="h-10 w-10 rounded-xl bg-primary/10 text-primary grid place-items-center font-black">
                    {a.type === "check-in" || a.type === "in" ? "↓" : "↑"}
                  </div>
                  <div className="flex-1 rounded-xl border border-border/60 p-3">
                    <div className="flex justify-between gap-2">
                      <b className="text-xs">
                        {a.type === "check-in" || a.type === "in"
                          ? "تسجيل حضور"
                          : "تسجيل انصراف"}
                      </b>
                      <span className="mono text-xs">
                        {arTime(a.timestamp, organizationTimeZone)}
                      </span>
                    </div>
                    <div className="text-[10px] text-muted-foreground mt-1">
                      {arDate(a.timestamp, organizationTimeZone)} ·{" "}
                      {a.locationName || "الموقع المسجل"}
                    </div>
                  </div>
                </div>
              ))}
            {!attendance.length &&
              (secondaryFailures.includes("attendance") ? (
                <LoadFailureNotice
                  title="تعذر تحميل سجل النشاط"
                  description="لا يمكن تأكيد عدم وجود عمليات حضور أو انصراف."
                  onRetry={retrySecondaryData}
                  retrying={retrying}
                />
              ) : (
                <Empty />
              ))}
          </div>
        </section>
      )}

      {tab === "schedule" && (
        <section className="hud-card p-5">
          <h2 className="font-black text-xl">الدوام والمناوبات</h2>
          <div className="grid sm:grid-cols-3 gap-3 mt-5">
            <Metric
              label="نوع الجدول"
              value={
                employee.scheduleType === "ROTATION" ? "تناوبي" : "اعتيادي"
              }
            />
            <Metric
              label="أيام العمل"
              value={
                (employee.rotationDaysOn ?? employee.workDaysJson)
                  ? (employee.rotationDaysOn ?? "محدد")
                  : "—"
              }
            />
            <Metric
              label="أيام الراحة"
              value={employee.rotationDaysOff ?? "—"}
            />
          </div>
          <div className="mt-4 rounded-2xl border p-4 text-sm">
            ساعات العمل:{" "}
            <b>{employee.workStartTime || employee.rotationStartTime || "—"}</b>{" "}
            → <b>{employee.workEndTime || employee.rotationEndTime || "—"}</b>
          </div>
        </section>
      )}

      {tab === "requests" && (
        <section className="space-y-4">
          <div className="hud-card p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-black text-xl">طلباتي</h2>
              <p className="text-xs text-muted-foreground mt-1">
                الإجازات المرتبطة بسياسة الخادم وحالة الموافقات.
              </p>
            </div>
            <button className="btn-primary text-xs" onClick={() => setLeaveFormOpen((value) => !value)} disabled={!leaveTypes.length}>
              {leaveFormOpen ? "إغلاق النموذج" : editingLeaveId ? "متابعة التعديل" : "طلب إجازة"}
            </button>
          </div>
          {leaveError && <div className="mt-4 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{leaveError}</div>}
          {secondaryFailures.includes("leaveTypes") && (
            <div className="mt-3 text-sm text-destructive" role="status">
              تعذر تحميل أنواع الإجازات، لذلك لا يمكن فتح نموذج طلب الإجازة. أعد المحاولة من التنبيه أعلاه.
            </div>
          )}
          {secondaryFailures.includes("timezone") && (
            <div className="mt-3 text-sm text-destructive" role="status">
              تعذر تحميل المنطقة الزمنية للمؤسسة؛ لن يتم إرسال طلب إجازة حتى ينجح تحميلها.
            </div>
          )}
          {leaveFormOpen && <form onSubmit={submitLeave} className="mt-5 grid gap-3 rounded-2xl border border-primary/20 bg-primary/5 p-4 sm:grid-cols-2">
            <div className="font-black sm:col-span-2">{editingLeaveId ? "تعديل طلب الإجازة المعاد" : "طلب إجازة جديد"}</div>
            <label className="text-xs font-bold">نوع الإجازة
              <select value={leaveTypeId} onChange={(event) => setLeaveTypeId(event.target.value)} className="mt-1 w-full rounded-xl border bg-background px-3 py-2.5 text-sm">
                {leaveTypes.map((type) => <option key={type.id} value={type.id}>{type.name} · {type.unit === "hour" ? "بالساعات" : "بالأيام"}</option>)}
              </select>
            </label>
            <label className="text-xs font-bold">من<input type="date" value={leaveStart} onChange={(event) => setLeaveStart(event.target.value)} className="mt-1 w-full rounded-xl border bg-background px-3 py-2.5 text-sm" /></label>
            <label className="text-xs font-bold">إلى<input type="date" value={leaveEnd} min={leaveStart || undefined} onChange={(event) => setLeaveEnd(event.target.value)} className="mt-1 w-full rounded-xl border bg-background px-3 py-2.5 text-sm" /></label>
            {leaveTypes.find((item) => String(item.id) === leaveTypeId)?.unit === "hour" && <>
              <label className="text-xs font-bold">وقت البداية<input type="time" value={leaveStartTime} onChange={(event) => setLeaveStartTime(event.target.value)} className="mt-1 w-full rounded-xl border bg-background px-3 py-2.5 text-sm" /></label>
              <label className="text-xs font-bold">وقت النهاية<input type="time" value={leaveEndTime} onChange={(event) => setLeaveEndTime(event.target.value)} className="mt-1 w-full rounded-xl border bg-background px-3 py-2.5 text-sm" /></label>
            </>}
            <label className="text-xs font-bold sm:col-span-2">السبب<textarea value={leaveReason} onChange={(event) => setLeaveReason(event.target.value)} rows={3} className="mt-1 w-full rounded-xl border bg-background px-3 py-2.5 text-sm" placeholder="اكتب سبب الطلب بوضوح" /></label>
            <button type="submit" disabled={leaveBusy} className="btn-primary sm:col-span-2 disabled:opacity-60">{leaveBusy ? "جارٍ الحفظ…" : editingLeaveId ? "حفظ التعديل وإعادة الإرسال" : "إرسال للمراجعة"}</button>
            {editingLeaveId && <button type="button" disabled={leaveBusy} onClick={() => { setEditingLeaveId(null); setLeaveFormOpen(false); setLeaveError(""); }} className="btn-secondary sm:col-span-2">إلغاء التعديل</button>}
          </form>}
          <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {leaveBalances.map((balance) => {
              const type = leaveTypes.find((item) => String(item.id) === String(balance.leave_type_id));
              const closingMinutes = Number(balance.closing_minutes);
              const safeMinutes = Number.isFinite(closingMinutes) ? Math.max(0, closingMinutes) : 0;
              const workdayMinutes = employeeWorkdayMinutes(employee);
              const amount =
                type?.unit === "hour"
                  ? safeMinutes / 60
                  : type?.unit === "day" && workdayMinutes
                    ? safeMinutes / workdayMinutes
                    : safeMinutes;
              const unitLabel =
                type?.unit === "hour"
                  ? "ساعة"
                  : type?.unit === "day" && workdayMinutes
                    ? "يوم"
                    : "دقيقة";
              return <div key={`${balance.leave_type_id}:${balance.period_start}`} className="rounded-2xl border border-border/60 p-3"><div className="text-[10px] text-muted-foreground">{type?.name || "رصيد إجازة"}</div><div className="mt-1 text-lg font-black">{Number(amount.toFixed(2)).toLocaleString("ar-EG", { maximumFractionDigits: 2 })}<span className="mr-1 text-xs font-normal text-muted-foreground">{unitLabel}</span></div></div>;
            })}
            {!leaveBalances.length && (secondaryFailures.includes("leaveBalances") ? (
              <div className="col-span-full rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-center text-xs text-destructive">
                تعذر تحميل رصيد الإجازة؛ لا يمكن تأكيد عدم وجود رصيد.
              </div>
            ) : (
              <div className="col-span-full rounded-xl border border-dashed p-3 text-center text-xs text-muted-foreground">لا يوجد رصيد إجازة مسجل بعد.</div>
            ))}
          </div>
          <div className="mt-5 space-y-3">
            {[...leaveRequests, ...requests].map((r) => (
              <div
                key={`${r.leave_type_id || r.type}:${r.id}`}
                className="rounded-2xl border border-border/60 p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-sm">
                    {r.leave_type_id
                      ? (leaveTypes.find((type) => String(type.id) === String(r.leave_type_id))?.name || "إجازة")
                      : r.type === "permission"
                      ? "استئذان"
                      : r.type === "leave"
                        ? "إجازة"
                        : "انصراف مبكر"}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1">
                    {r.reason || "بدون سبب"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                <span className="badge">
                  {r.completed_at
                    ? "انتهت الإجازة"
                    : r.status === "approved"
                      ? "موافق عليه"
                      : r.status === "extended"
                        ? "ممددة"
                        : r.status === "returned"
                          ? r.actual_return_at
                            ? "عاد مبكرًا"
                            : "معاد للتعديل"
                          : r.status === "cancelled"
                            ? "ملغاة"
                            : r.status === "confirmed"
                              ? "تم التأكيد"
                              : r.status === "rejected"
                                ? "مرفوض"
                                : "قيد المراجعة"}
                </span>
                {r.leave_type_id && r.status === "returned" && !r.actual_return_at && !r.completed_at && (
                  <button type="button" onClick={() => editReturnedLeave(r)} className="btn-secondary px-3 py-1.5 text-[11px]">
                    تعديل وإعادة الإرسال
                  </button>
                )}
                {r.leave_type_id && ["approved", "extended"].includes(String(r.status)) && (
                  <span className="text-[10px] text-muted-foreground">لإلغاء الإجازة أو تمديدها أو تعديل موعد العودة، يرجى التواصل مع الإدارة.</span>
                )}
                </div>
                </div>
                {r.leave_type_id && <LeaveAttachments requestId={String(r.id)} />}
              </div>
            ))}
            {!requests.length && !leaveRequests.length && (
              secondaryFailures.includes("requests") || secondaryFailures.includes("leaveRequests") ? (
                <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-center text-sm text-destructive">
                  تعذر تحميل الطلبات؛ لا يمكن تأكيد أن سجل الطلبات فارغ.
                </div>
              ) : (
                <Empty text="لا توجد طلبات حتى الآن." />
              )
            )}
          </div>
          </div>
        </section>
      )}

      {tab === "security" && (
        <section className="hud-card p-5">
          <h2 className="font-black text-xl">أمان حسابي وملفي</h2>
          <div className="space-y-3 mt-5">
            <Info
              label="حالة الحساب"
              value={
                employee.status === "active" ? "نشط" : employee.status || "—"
              }
            />
            <Info label="الرقم الوظيفي" value={employee.jobNumber} />
            <Info label="الطلبات" value={`${requests.length} طلب`} />
            <Link
              to="/employee/profile"
              className="btn-primary inline-flex mt-2"
            >
              <UserRound className="ml-1 h-4 w-4" /> إدارة الملف الشخصي
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
function Metric({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="hud-card p-4">
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className="text-xl font-black mt-1">{value}</div>
    </div>
  );
}
function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl border p-3">
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className="font-bold text-sm mt-1">{value}</div>
    </div>
  );
}
function Empty({ text = "لا توجد بيانات حتى الآن." }: { text?: string }) {
  return (
    <div className="text-sm text-muted-foreground py-6 text-center">{text}</div>
  );
}

function LeaveAttachments({ requestId }: { requestId: string }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<HrLeaveAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = async () => {
    setBusy(true);
    setError("");
    try {
      setItems(await getBackendHrLeaveAttachments(requestId, "employee"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر تحميل المرفقات.");
    } finally {
      setBusy(false);
    }
  };

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setError("حجم الملف يتجاوز 10 ميغابايت.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await uploadBackendHrLeaveAttachment(requestId, file, "employee");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر رفع المرفق.");
      setBusy(false);
    }
  };

  const download = async (item: HrLeaveAttachment) => {
    setBusy(true);
    setError("");
    try {
      const blob = await downloadBackendHrLeaveAttachment(requestId, item.id, "employee");
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = item.fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر تنزيل المرفق.");
    } finally {
      setBusy(false);
    }
  };

  const preview = async (item: HrLeaveAttachment) => {
    const previewWindow = window.open("about:blank", "_blank");
    if (!previewWindow) {
      setError("اسمح بفتح نافذة المعاينة لهذا الموقع.");
      return;
    }
    previewWindow.opener = null;
    previewWindow.document.write(
      '<!doctype html><meta name="referrer" content="no-referrer">',
    );
    previewWindow.document.close();
    setBusy(true);
    setError("");
    try {
      const blob = await downloadBackendHrLeaveAttachment(requestId, item.id, "employee");
      const url = URL.createObjectURL(blob);
      previewWindow.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (cause) {
      previewWindow.close();
      setError(cause instanceof Error ? cause.message : "تعذرت معاينة المرفق.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (item: HrLeaveAttachment) => {
    if (!window.confirm(`حذف المرفق «${item.fileName}»؟`)) return;
    setBusy(true);
    setError("");
    try {
      await deleteBackendHrLeaveAttachment(requestId, item.id, "employee");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر حذف المرفق.");
      setBusy(false);
    }
  };

  return (
    <div className="border-t border-border/60 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          className="btn-secondary px-3 py-1.5 text-xs"
          onClick={() => {
            const next = !open;
            setOpen(next);
            if (next && items.length === 0) void refresh();
          }}
        >
          {open ? "إخفاء المرفقات" : `المرفقات (${items.length})`}
        </button>
        {open && (
          <label className="btn-secondary px-3 py-1.5 text-xs cursor-pointer">
            {busy ? "جارٍ المعالجة…" : "إرفاق ملف"}
            <input
              type="file"
              className="sr-only"
              accept=".pdf,.jpg,.jpeg,.png,.webp,.docx"
              disabled={busy}
              onChange={upload}
            />
          </label>
        )}
      </div>
      {open && (
        <div className="mt-3 space-y-2">
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          {busy && <p className="text-xs text-muted-foreground">جارٍ تحميل المرفقات…</p>}
          {items.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/40 p-2 text-xs">
              <div className="min-w-0">
                <div className="truncate font-bold">{item.fileName}</div>
                <div className="text-muted-foreground">{Math.max(1, Math.round(item.sizeBytes / 1024))} KB · {new Date(item.createdAt).toLocaleDateString("ar-EG")}{item.expiresAt ? ` · تنتهي ${new Date(item.expiresAt).toLocaleDateString("ar-EG")}` : ""}</div>
              </div>
              <div className="flex items-center gap-2">
                {(item.contentType === "application/pdf" || item.contentType.startsWith("image/")) && (
                  <button type="button" disabled={busy} onClick={() => void preview(item)} className="btn-secondary px-2 py-1">معاينة</button>
                )}
                <button type="button" disabled={busy} onClick={() => void download(item)} className="btn-secondary px-2 py-1">تنزيل</button>
                <button type="button" disabled={busy} onClick={() => void remove(item)} className="btn-secondary px-2 py-1">حذف</button>
              </div>
            </div>
          ))}
          {!busy && items.length === 0 && !error && <p className="text-xs text-muted-foreground">لا توجد مرفقات لهذا الطلب.</p>}
        </div>
      )}
    </div>
  );
}
