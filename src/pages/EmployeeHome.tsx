import { getBackendApiUrl } from "@/lib/apiUrl";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { RefreshCw, X } from "lucide-react";
import Brand from "@/components/Brand";
import AttendanceActionIcon from "@/components/employee/AttendanceActionIcon";
import { currentSession } from "@/lib/auth";
import { getDailyStatus, type DailyStatusCode, type DailyStatusRow } from "@/lib/dailyStatus";
import { getCountdownDisplayUnits } from "@/lib/countdownDisplay";
import { getSettings, type RequestType } from "@/lib/storage";
import {
  backendEnabled,
  getBackendAttendance,
  getBackendEmployeeAttendancePolicy,
  getBackendEmployeeProfile,
  getBackendHrLeaveRequests,
  type HrLeaveRequest,
  getBackendLocations,
  getBackendRequests,
  createBackendRequest,
} from "@/lib/backend";
import {
  getEmployeeScheduleStatus,
  getActiveWorkPeriod,
  getScheduleCountdown,
  getEmployeeWorkPeriod,
} from "@/lib/schedule";
import {
  formatDurationMinutes,
  formatTime,
  minutesBetween,
  normalizeDigits,
} from "@/lib/utils";
import type {
  AttendanceRecord,
  Employee,
  EmployeeRequest,
  EscapeEvent,
  Location,
} from "@/types";
import {
  getSystemTimeZone,
  zonedDateTimeToIso,
} from "@/lib/systemTimezone";
const PROFILE_TIMEOUT_MS = 12000;
const API_URL = getBackendApiUrl();

function periodRecords(
  rows: AttendanceRecord[],
  employeeId: string,
  start: Date | null,
  end: Date | null,
) {
  if (!start || !Number.isFinite(start.getTime())) return [];
  return rows
    .filter((record) => {
      if (record.employeeId !== employeeId) return false;

      const timestamp = new Date(record.timestamp).getTime();

      return (
        Number.isFinite(timestamp) &&
        timestamp >= start.getTime() &&
        (!end || timestamp <= end.getTime() + 60000)
      );
    })
    .sort(
      (a, b) =>
        new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
    );
}

function calendarDayRecords(
  rows: AttendanceRecord[],
  employeeId: string,
  day: string,
  timeZone: string,
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
  const [year, month, date] = day.split("-").map(Number);
  const nextDate = new Date(Date.UTC(year, month - 1, date + 1));
  const nextDay = [
    nextDate.getUTCFullYear(),
    String(nextDate.getUTCMonth() + 1).padStart(2, "0"),
    String(nextDate.getUTCDate()).padStart(2, "0"),
  ].join("-");

  try {
    const start = new Date(zonedDateTimeToIso(day, "00:00", timeZone)).getTime();
    const end = new Date(zonedDateTimeToIso(nextDay, "00:00", timeZone)).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];

    return rows
      .filter((record) => {
        if (record.employeeId !== employeeId) return false;
        const timestamp = new Date(record.timestamp).getTime();
        return Number.isFinite(timestamp) && timestamp >= start && timestamp < end;
      })
      .sort(
        (a, b) =>
          new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
      );
  } catch {
    return [];
  }
}

function clockText(value: string | undefined, fallback = "غير محدد") {
  return /^\d{1,2}:\d{2}$/.test(String(value || "")) ? String(value) : fallback;
}

function findNextWorkPeriod(employee: Employee | null, now: Date) {
  if (!employee) return null;
  const timeZone = getSystemTimeZone();
  if (String(employee.scheduleType ?? "ADMIN").toUpperCase() === "ROTATION") {
    const startDay = String(employee.rotationStartDate || "").slice(0, 10);
    const startTime = String(
      employee.workStartTime || employee.rotationStartTime || "",
    );
    if (/^\d{4}-\d{2}-\d{2}$/.test(startDay) && /^\d{1,2}:[0-5]\d$/.test(startTime)) {
      try {
        const firstStart = new Date(
          zonedDateTimeToIso(startDay, startTime, timeZone),
        );
        if (Number.isFinite(firstStart.getTime()) && firstStart > now) {
          const firstPeriod = getEmployeeWorkPeriod(
            employee,
            new Date(firstStart.getTime() + 1000),
            timeZone,
          );
          if (
            firstPeriod.start &&
            firstPeriod.end &&
            firstPeriod.start.getTime() > now.getTime()
          ) return firstPeriod;
        }
      } catch {
        // Invalid or incomplete rotation data is shown as unavailable.
      }
    }
  }
  const todayKey = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const [year, month, day] = todayKey.split("-").map(Number);
  for (let offset = 0; offset <= 70; offset += 1) {
    const probeDate = new Date(Date.UTC(year, month - 1, day + offset));
    const probeDay = [
      probeDate.getUTCFullYear(),
      String(probeDate.getUTCMonth() + 1).padStart(2, "0"),
      String(probeDate.getUTCDate()).padStart(2, "0"),
    ].join("-");
    let probe: Date;
    try {
      probe = new Date(zonedDateTimeToIso(probeDay, "12:00", timeZone));
    } catch {
      continue;
    }
    if (!Number.isFinite(probe.getTime())) continue;
    const candidate =
      String(employee.scheduleType ?? "ADMIN").toUpperCase() === "ADMIN"
        ? getActiveWorkPeriod(employee, probe, timeZone)
        : getEmployeeWorkPeriod(employee, probe, timeZone);
    if (
      (candidate.isWorkDay || candidate.kind === "NOT_STARTED") &&
      candidate.start &&
      candidate.end &&
      candidate.start.getTime() > now.getTime()
    ) return candidate;
  }
  return null;
}

function damascusToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: getSystemTimeZone(),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

async function loadAvatar(value: string | null, id: string) {
  if (!value) return null;
  if (value.startsWith("data:")) return value;

  const token = localStorage.getItem("hadir.api.token.employee") || "";

  try {
    const response = await fetch(
      `${API_URL}/api/employees/${encodeURIComponent(id)}/avatar`,
      {
        headers: {
          authorization: `Bearer ${token}`,
        },
        cache: "no-store",
      },
    );

    if (!response.ok) return null;

    const blob = await response.blob();
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

async function loadEmployeeEscapeEvents(
  employeeId: string,
): Promise<EscapeEvent[]> {
  const token = localStorage.getItem("hadir.api.token.employee") || "";

  try {
    const response = await fetch(
      `${API_URL}/api/escape-events?employeeId=${encodeURIComponent(
        employeeId,
      )}&limit=20`,
      {
        headers: {
          authorization: `Bearer ${token}`,
        },
        credentials: "include",
        cache: "no-store",
      },
    );

    if (!response.ok) return [];

    const data = await response.json().catch(() => []);

    return Array.isArray(data) ? (data as EscapeEvent[]) : [];
  } catch {
    return [];
  }
}


type SmartCountdownState = {
  kind: "next" | "off" | "active" | "leave" | "permission" | "completed";
  target: Date | null;
  badge: string;
  title: string;
  helper: string;
  tone: "blue" | "amber" | "green" | "purple" | "cyan";
};

type EmployeeDisplayStatus =
  | DailyStatusCode
  | "REST_AFTER_WORK"
  | "COMPLETED"
  | "ATTENDANCE_UNAVAILABLE";

function formatDateTimeForEmployee(value: Date) {
  return value.toLocaleString("ar-EG", {
    timeZone: getSystemTimeZone(),
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function SmartCountdownPanel({
  state,
  now,
}: {
  state: SmartCountdownState;
  now: Date;
}) {
  const remaining = state.target
    ? Math.max(0, Math.floor((state.target.getTime() - now.getTime()) / 1000))
    : null;
  const days = remaining === null ? 0 : Math.floor(remaining / 86_400);
  const dayMode = remaining !== null && days > 0;
  const units = getCountdownDisplayUnits(remaining ?? 0, dayMode);

  const tones: Record<SmartCountdownState["tone"], string> = {
    blue: "border-border/70 bg-secondary/50 text-accent",
    amber: "border-border/70 bg-secondary/50 text-[hsl(var(--warning))]",
    green: "border-border/70 bg-secondary/50 text-primary",
    purple: "border-border/70 bg-secondary/50 text-[hsl(var(--chart-violet))]",
    cyan: "border-border/70 bg-secondary/50 text-accent",
  };

  const formatUnit = (value: number) =>
    normalizeDigits(String(value).padStart(2, "0"));

  return (
    <div className="relative mt-5 overflow-hidden rounded-2xl border border-border/80 bg-card p-4 text-card-foreground shadow-sm sm:p-5">
      <div className="pointer-events-none absolute -left-12 -top-16 h-36 w-36 rounded-full bg-primary/10 blur-3xl" />

      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">متابعة الدوام</div>
          <h2 className="mt-1 text-base font-extrabold text-card-foreground sm:text-lg">
            {state.title}
          </h2>
        </div>
        <span
          className={`shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-bold ${tones[state.tone]}`}
        >
          {state.badge}
        </span>
      </div>

      <div className="relative mt-6 text-center">
        {remaining === null ? (
          <div className="py-3 text-sm font-bold text-muted-foreground">
            {state.kind === "completed"
              ? state.helper
              : state.kind === "leave" || state.kind === "permission"
                ? "موعد العودة غير متاح حاليًا"
                : "موعد الدوام غير متاح حاليًا"}
          </div>
        ) : remaining === 0 ? (
          <div className="py-3 text-xl font-black text-primary">
            حان الموعد
          </div>
        ) : (
          <div
            dir="ltr"
            className="flex items-start justify-center gap-1 font-mono text-4xl font-black tracking-wider text-foreground tabular-nums sm:text-5xl"
            aria-label={units.map((unit) => `${unit.value} ${unit.label}`).join("، ")}
          >
            {units.map((unit, index) => (
              <div key={unit.key} className="flex items-start">
                {index > 0 && (
                  <span className="px-0.5 pt-0.5 text-3xl text-muted-foreground sm:text-4xl">
                    :
                  </span>
                )}
                <div className="flex min-w-[3.2rem] flex-col items-center gap-0.5 sm:min-w-[3.8rem]">
                  <span className={unit.key === "days" || unit.key === "seconds" ? "text-primary" : ""}>
                    {formatUnit(unit.value)}
                  </span>
                  <span dir="rtl" className="font-sans text-[10px] font-semibold leading-none tracking-normal text-muted-foreground">
                    {unit.label}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="relative mt-5 rounded-xl border border-border/70 bg-muted/60 px-3 py-3 text-center text-xs leading-6 text-foreground">
        {state.helper}
      </div>
    </div>
  );
}

export default function EmployeeHome() {
  const nav = useNavigate();
  const session = currentSession();
  const sessionKey = session
    ? `${session.employeeId}|${session.jobNumber}|${session.loginAt}|${session.role ?? ""}`
    : null;
  const [now, setNow] = useState(new Date());
  const [emp, setEmp] = useState<Employee | null>(null);
  const [avatarSrc, setAvatarSrc] = useState<string | null>(null);
  const [locations, setLocations] = useState<Location[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [attendanceReady, setAttendanceReady] = useState(false);
  const [attendanceError, setAttendanceError] = useState<string | null>(null);
  const [attendanceRetryCount, setAttendanceRetryCount] = useState(0);
  const [attendancePolicy, setAttendancePolicy] = useState<{
    allowEarlyCheckIn: boolean;
    earlyCheckInGraceMinutes: number;
  } | null>(null);
  const [requests, setRequests] = useState<EmployeeRequest[]>([]);
  const [dailyStatusRow, setDailyStatusRow] = useState<DailyStatusRow | null>(null);
  const [hrLeaveRequests, setHrLeaveRequests] = useState<HrLeaveRequest[]>([]);
  const [escapeEvents, setEscapeEvents] = useState<EscapeEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showRequest, setShowRequest] = useState(false);
  const [requestType, setRequestType] = useState<RequestType>("permission");
  const [reason, setReason] = useState("");
  const [requestSent, setRequestSent] = useState(false);
  const [requestStartDate, setRequestStartDate] = useState("");
  const [requestEndDate, setRequestEndDate] = useState("");
  const [requestStartTime, setRequestStartTime] = useState("09:00");
  const [requestEndTime, setRequestEndTime] = useState("10:00");
  const [showProfile, setShowProfile] = useState(false);
  const loadingRef = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!sessionKey) {
      nav("/login", { replace: true });
      return;
    }

    let cancelled = false;

    const load = async (initial = false) => {
      if (loadingRef.current) return;
      loadingRef.current = true;

      if (initial) {
        setLoading(true);
        setError(null);
      }

      try {
        if (!backendEnabled) {
          throw new Error("الخادم غير مفعّل. يرجى المحاولة لاحقاً.");
        }

        const timeout = new Promise<never>((_, reject) =>
          window.setTimeout(
            () => reject(new Error("انتهت مهلة الاتصال بالخادم.")),
            PROFILE_TIMEOUT_MS,
          ),
        );
        const profile = await Promise.race([
          getBackendEmployeeProfile(),
          timeout,
        ]);

        if (cancelled) return;
        if (!profile?.id) {
          throw new Error("لم يتم العثور على ملف الموظف المرتبط بحسابك.");
        }

        setEmp(profile);

        if (profile.avatar) {
          const src = await loadAvatar(profile.avatar, profile.id);
          if (!cancelled) setAvatarSrc(src);
        } else {
          setAvatarSrc(null);
        }

        setAttendanceReady(false);
        setAttendanceError(null);
        const [a, l, r, e, p, hrLeaves, dailyStatus] = await Promise.allSettled([
          getBackendAttendance(500),
          getBackendLocations(),
          getBackendRequests("employee"),
          loadEmployeeEscapeEvents(profile.id),
          getBackendEmployeeAttendancePolicy(),
          getBackendHrLeaveRequests(profile.id, "employee"),
          getDailyStatus(damascusToday()),
        ]);

        if (cancelled) return;

        if (a.status === "fulfilled" && Array.isArray(a.value)) {
          setAttendance(a.value);
          setAttendanceReady(true);
          setAttendanceError(null);
        } else {
          setAttendanceReady(false);
          setAttendanceError(
            a.status === "rejected" && a.reason instanceof Error
              ? `تعذر تحميل سجل الحضور: ${a.reason.message}`
              : "تعذر تحميل سجل الحضور بسبب استجابة غير صالحة من الخادم.",
          );
        }
        if (l.status === "fulfilled" && Array.isArray(l.value)) {
          setLocations(l.value);
        }
        if (r.status === "fulfilled" && Array.isArray(r.value)) {
          setRequests(r.value);
        }
        if (e.status === "fulfilled" && Array.isArray(e.value)) {
          setEscapeEvents(e.value);
        }
        if (p.status === "fulfilled") {
          setAttendancePolicy(p.value);
        }
        if (hrLeaves.status === "fulfilled" && Array.isArray(hrLeaves.value)) {
          setHrLeaveRequests(hrLeaves.value);
        }
        if (dailyStatus.status === "fulfilled") {
          const currentRow = dailyStatus.value.employees.find(
            (row) =>
              row.employeeId === profile.id &&
              row.attendanceDay === dailyStatus.value.attendanceDay,
          );
          setDailyStatusRow(currentRow || null);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "تعذر تحميل بيانات الموظف.",
          );
        }
      } finally {
        if (!cancelled && initial) setLoading(false);
        loadingRef.current = false;
      }
    };

    void load(true);

    const refresh = () => void load(false);
    const refreshTimer = window.setInterval(refresh, 60000);

    window.addEventListener("hadir:cloud-data-changed", refresh);
    window.addEventListener("hadir:d1-view-changed", refresh);

    return () => {
      cancelled = true;
      window.clearInterval(refreshTimer);
      window.removeEventListener("hadir:cloud-data-changed", refresh);
      window.removeEventListener("hadir:d1-view-changed", refresh);
    };
  }, [sessionKey, nav, attendanceRetryCount]);

  useEffect(() => {
    return () => {
      if (avatarSrc?.startsWith("blob:")) {
        URL.revokeObjectURL(avatarSrc);
      }
    };
  }, [avatarSrc]);

  const settings = getSettings();
  const todayIso = damascusToday();
  const systemTimeZone = getSystemTimeZone();
  const currentDailyStatus =
    dailyStatusRow?.attendanceDay === todayIso ? dailyStatusRow : null;
  const schedule = useMemo(
    () => getEmployeeScheduleStatus(emp, now, systemTimeZone),
    [emp, now, systemTimeZone],
  );
  const period = useMemo(
    () => getActiveWorkPeriod(emp, now, systemTimeZone),
    [emp, now, systemTimeZone],
  );
  const scheduleCountdown = useMemo(
    () => getScheduleCountdown(emp, now, systemTimeZone),
    [emp, now, systemTimeZone],
  );
  const nextWorkPeriod = useMemo(() => findNextWorkPeriod(emp, now), [emp, now]);
  const dailyAttendanceMode =
    emp?.scheduleType === "ROTATION" &&
    emp.rotationDailyAttendanceEnabled === true;
  const currentRecords = useMemo(
    () => {
      if (!attendanceReady) return [];
      return dailyAttendanceMode
        ? calendarDayRecords(attendance, emp?.id || "", todayIso, systemTimeZone)
        : periodRecords(attendance, emp?.id || "", period.start, period.end);
    },
    [
      attendance,
      attendanceReady,
      dailyAttendanceMode,
      emp?.id,
      period.start,
      period.end,
      todayIso,
      systemTimeZone,
    ],
  );
  const latest = useMemo(
    () =>
      currentRecords
        .slice()
        .sort(
          (a, b) =>
            new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
        )[0],
    [currentRecords],
  );
  const openSession = latest?.type === "check-in" ? latest : undefined;
  const pair = useMemo(() => {
    if (openSession) {
      return { checkIn: openSession, checkOut: undefined };
    }

    const checkInRecord = currentRecords.find(
      (record) => record.type === "check-in",
    );
    const checkOutRecord = checkInRecord
      ? currentRecords.find(
          (record) =>
            record.type === "check-out" &&
            new Date(record.timestamp).getTime() >=
              new Date(checkInRecord.timestamp).getTime(),
        )
      : undefined;

    return { checkIn: checkInRecord, checkOut: checkOutRecord };
  }, [openSession, currentRecords]);
  const checkIn = pair.checkIn;
  const checkOut = pair.checkOut;
  const workedMinutes = checkIn
    ? minutesBetween(
        checkIn.timestamp,
        checkOut?.timestamp ?? now.toISOString(),
      )
    : 0;
  const rotationDayPeriod = useMemo(() => {
    if (emp?.scheduleType !== "ROTATION") return null;
    try {
      const endOfLocalDay = new Date(
        zonedDateTimeToIso(todayIso, "23:59", systemTimeZone),
      );
      return getEmployeeWorkPeriod(emp, endOfLocalDay, systemTimeZone);
    } catch {
      return null;
    }
  }, [emp, todayIso, systemTimeZone]);
  const earlyCheckInPeriod =
    emp?.scheduleType === "ROTATION" &&
    !period.start &&
    rotationDayPeriod?.isWorkDay
      ? rotationDayPeriod
      : period;
  const periodStartDay = earlyCheckInPeriod.start
    ? new Intl.DateTimeFormat("en-CA", { timeZone: systemTimeZone }).format(
        earlyCheckInPeriod.start,
      )
    : "";
  const earlyCheckInMinutes =
    attendancePolicy?.allowEarlyCheckIn === true
      ? Math.min(
          180,
          Math.max(
            0,
            Math.floor(Number(attendancePolicy.earlyCheckInGraceMinutes) || 0),
          ),
        )
      : 0;
  const earlyCheckInOpensAt =
    earlyCheckInPeriod.start && earlyCheckInMinutes > 0
      ? new Date(earlyCheckInPeriod.start.getTime() - earlyCheckInMinutes * 60000)
      : null;
  const earlyCheckInWindowOpen = Boolean(
    period.kind === "NOT_STARTED" &&
      earlyCheckInPeriod.start &&
      earlyCheckInPeriod.end &&
      (emp?.scheduleType !== "ROTATION" || periodStartDay === todayIso) &&
      earlyCheckInOpensAt &&
      now >= earlyCheckInOpensAt &&
      now < earlyCheckInPeriod.start,
  );
  const dailyAttendanceClock = String(
    emp?.rotationDailyAttendanceTime || "12:00",
  );
  const dailyAttendanceCheckpoint = useMemo(() => {
    const [hourText, minuteText] = dailyAttendanceClock.split(":");
    const hour = Number(hourText);
    const minute = Number(minuteText);
    if (
      !dailyAttendanceMode ||
      !/^\d{1,2}:[0-5]\d$/.test(dailyAttendanceClock) ||
      !Number.isInteger(hour) ||
      hour < 0 ||
      hour > 23 ||
      !Number.isInteger(minute)
    )
      return null;
    try {
      return new Date(
        zonedDateTimeToIso(
          todayIso,
          `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
          systemTimeZone,
        ),
      );
    } catch {
      return null;
    }
  }, [dailyAttendanceMode, dailyAttendanceClock, todayIso, systemTimeZone]);
  // The central engine gates daily rotation attendance by its configured
  // checkpoint and the local calendar day; it does not infer this from the
  // current UI workday label.
  const dailyAttendanceWindowOpen = Boolean(
    dailyAttendanceMode &&
      dailyAttendanceCheckpoint &&
      now.getTime() >= dailyAttendanceCheckpoint.getTime(),
  );
  const canCheckIn = Boolean(
    emp &&
      attendanceReady &&
      (dailyAttendanceMode
        ? schedule.isWorkDay && dailyAttendanceWindowOpen
        : (period.isWorkDay &&
            period.end !== null &&
            now.getTime() < period.end.getTime()) ||
          earlyCheckInWindowOpen) &&
      period.kind !== "INVALID" &&
      !openSession &&
      !currentRecords.some((record) => record.type === "check-in"),
  );
  // Checkout permission also includes per-employee early-checkout policies
  // and approved requests. Only the central engine has the complete decision.
  const canCheckOut = Boolean(emp && attendanceReady && openSession);
  let late = 0;
  if (checkIn && period.start) {
    late = Math.max(
      0,
      Math.round(
        (new Date(checkIn.timestamp).getTime() - period.start.getTime()) /
          60000,
      ) - (emp?.gracePeriodMinutes ?? settings.lateGraceMinutes ?? 10),
    );
  }
  const locationName = emp?.locationId
    ? locations.find((location) => location.id === emp.locationId)?.name ||
      "الموقع المخصص"
    : "المقر الرئيسي";
  const isRotation = emp?.scheduleType === "ROTATION";
  const rotationOn = Math.max(1, Math.floor(emp?.rotationDaysOn ?? 4));
  const rotationOff = Math.max(0, Math.floor(emp?.rotationDaysOff ?? 4));
  const rotationStartClock = clockText(
    emp?.rotationStartTime || emp?.workStartTime,
    "غير محدد",
  );
  const rotationEndClock = clockText(
    emp?.rotationEndTime || emp?.workEndTime,
    "غير محدد",
  );
  const shiftDurationLabel = isRotation
    ? `${rotationOn} أيام عمل + ${rotationOff} أيام راحة`
    : period.start && period.end
      ? `${formatTime(period.start.toISOString())} → ${formatTime(period.end.toISOString())}`
      : "حسب الجدول الإداري";
  const shiftHoursLabel =
    period.start && period.end
      ? `${formatTime(period.start.toISOString())} → ${formatTime(period.end.toISOString())}`
      : `${rotationStartClock} → ${rotationEndClock}`;
  const todayRequests = useMemo(
    () =>
      requests.filter((request) => {
        const start = String(
          request.startDate || request.createdAt || "",
        ).slice(0, 10);
        const end = String(
          request.endDate || request.startDate || request.createdAt || "",
        ).slice(0, 10);
        return (
          ["approved", "confirmed"].includes(String(request.status)) &&
          start <= todayIso &&
          todayIso <= end
        );
      }),
    [requests, todayIso],
  );
  const latestEscape = useMemo(
    () =>
      escapeEvents
        .slice()
        .sort(
          (a, b) =>
            new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
        )[0],
    [escapeEvents],
  );
  const isEscaped = latestEscape?.status === "escaped";
  const activeHrLeaveRequest =
    hrLeaveRequests.find((request) => {
      if (
        !["approved", "extended", "partially_cancelled"].includes(
          String(request.status),
        )
      ) {
        return false;
      }

      const start = Date.parse(String(request.start_at || ""));
      const effectiveEnd = Date.parse(
        String(
          request.effective_end_at ||
            request.actual_return_at ||
            request.end_at ||
            "",
        ),
      );

      return (
        Number.isFinite(start) &&
        Number.isFinite(effectiveEnd) &&
        effectiveEnd > start &&
        now.getTime() >= start &&
        now.getTime() < effectiveEnd
      );
    }) || null;
  const activeLeaveRequests = todayRequests.filter(
    (request) => String(request.type).toLowerCase() === "leave",
  );
  const activeLeave =
    activeLeaveRequests.length > 0 ||
    Boolean(activeHrLeaveRequest) ||
    currentDailyStatus?.status === "LEAVE";
  const activeLeaveEndDates = activeLeaveRequests
    .map((request) => String(request.endDate || request.startDate || "").slice(0, 10))
    .filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))
    .sort();
  const activeLeaveEndDate = activeLeaveEndDates.pop() || null;
  const leaveReturnPeriod = useMemo(() => {
    if (!emp || !activeLeaveEndDate) return null;
    try {
      const afterLeave = new Date(
        zonedDateTimeToIso(activeLeaveEndDate, "23:59", systemTimeZone),
      );
      return findNextWorkPeriod(emp, afterLeave);
    } catch {
      return null;
    }
  }, [emp, activeLeaveEndDate, systemTimeZone]);
  const activePermissionRequest =
    requests.find((request) => {
      if (
        String(request.type).toLowerCase() !== "permission" ||
        !["approved", "confirmed"].includes(String(request.status))
      ) {
        return false;
      }

      const start = Date.parse(String(request.startAt || ""));
      const end = Date.parse(String(request.endAt || ""));

      return (
        Number.isFinite(start) &&
        Number.isFinite(end) &&
        end > start &&
        now.getTime() >= start &&
        now.getTime() < end
      );
    }) || null;
  const activePermission = Boolean(activePermissionRequest);

  let attendanceStatus: EmployeeDisplayStatus = attendanceReady
    ? "REST"
    : "ATTENDANCE_UNAVAILABLE";

  if (!attendanceReady) {
    attendanceStatus = "ATTENDANCE_UNAVAILABLE";
  } else if (isEscaped) {
    attendanceStatus = "ESCAPED";
  } else if (activeLeave) {
    attendanceStatus = "LEAVE";
  } else if (activePermission) {
    attendanceStatus = "PERMISSION";
  } else if (checkOut) {
    attendanceStatus = "COMPLETED";
  } else if (
    period.kind === "ADMIN" &&
    period.end &&
    now.getTime() >= period.end.getTime()
  ) {
    attendanceStatus = "REST_AFTER_WORK";
  } else if (period.kind === "NOT_STARTED") {
    // Time-dependent state: this must be derived from `now`, not a stale API snapshot.
    attendanceStatus = "NOT_STARTED";
  } else if (schedule.isWorkDay) {
    attendanceStatus =
      openSession || checkIn ? (late > 0 ? "LATE" : "PRESENT") : "ABSENT";
  } else if (period.kind === "INVALID") {
    attendanceStatus = "INVALID";
  }

  const statusMeta: Record<
    EmployeeDisplayStatus,
    { label: string; detail: string; tone: string }
  > = {
    ESCAPED: {
      label: "مغادرة غير مسجلة",
      detail: "تحتاج حالة الانصراف إلى مراجعة الإدارة.",
      tone: "danger",
    },
    ABSENT: {
      label: "لم يُسجّل الحضور",
      detail: "لا يوجد تسجيل حضور أو عذر معتمد لهذا اليوم.",
      tone: "danger",
    },
    LEAVE: {
      label: "إجازة معتمدة",
      detail: "أنت في إجازة معتمدة اليوم.",
      tone: "accent",
    },
    PERMISSION: {
      label: "إذن معتمد",
      detail: "لديك إذن معتمد من الإدارة.",
      tone: "accent",
    },
    PRESENT: {
      label: "حضور مسجّل",
      detail: "تم تسجيل حضورك لهذا اليوم.",
      tone: "primary",
    },
    LATE: {
      label: "حضور مسجّل متأخرًا",
      detail: "تم تسجيل حضورك بعد بداية الدوام.",
      tone: "warning",
    },
    REST: {
      label: "راحة مجدولة",
      detail: "لا يوجد دوام مقرر لهذا اليوم.",
      tone: "accent",
    },
    REST_AFTER_WORK: {
      label: "انتهى دوام اليوم",
      detail: "تبدأ الفترة التالية وفق جدول الدوام.",
      tone: "accent",
    },
    NOT_STARTED: {
      label: "قبل موعد الدوام",
      detail: "لم يحن وقت بداية الدوام بعد.",
      tone: "secondary",
    },
    COMPLETED: {
      label: "انصراف مسجّل",
      detail: "اكتمل دوام اليوم وتم تسجيل الانصراف.",
      tone: "accent",
    },
    INVALID: {
      label: "بيانات الدوام تحتاج تحديثًا",
      detail: "تعذر تحديد جدول الدوام؛ يرجى مراجعة الإدارة.",
      tone: "danger",
    },
    ATTENDANCE_UNAVAILABLE: {
      label: "سجل الحضور غير متاح",
      detail: "تعذر التحقق من سجل الحضور؛ أعد المحاولة قبل تسجيل أي إجراء.",
      tone: "danger",
    },
    HOLIDAY: {
      label: "عطلة رسمية",
      detail: "لا يوجد دوام مجدول خلال العطلة الرسمية.",
      tone: "accent",
    },
  };
  const visibleAttendanceStatus: EmployeeDisplayStatus =
    !attendanceReady
      ? "ATTENDANCE_UNAVAILABLE"
      : isEscaped || currentDailyStatus?.status === "ESCAPED"
      ? "ESCAPED"
      : activeLeave
        ? "LEAVE"
        : activePermission
          ? "PERMISSION"
          : checkOut
            ? "COMPLETED"
            : currentDailyStatus?.status ?? attendanceStatus;
  const activeStatus = statusMeta[visibleAttendanceStatus];
  const scheduleBadge =
    currentDailyStatus?.status === "HOLIDAY"
      ? "عطلة رسمية"
      : schedule.isWorkDay
        ? "دوام مجدول"
        : period.kind === "NOT_STARTED"
          ? "موعد قادم اليوم"
          : "راحة مجدولة";
  const isRangedRequest =
    requestType === "permission" || requestType === "leave";
  const sendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emp) return;
    if (isRangedRequest && (!requestStartDate || !requestEndDate)) {
      setError("يرجى تحديد تاريخ البداية وتاريخ النهاية.");
      return;
    }
    if (isRangedRequest && requestEndDate < requestStartDate) {
      setError("تاريخ النهاية يجب أن يكون في نفس يوم البداية أو بعده.");
      return;
    }
    try {
      setError(null);
      const timezone = getSystemTimeZone();
      let permissionInterval: {
        startAt?: string;
        endAt?: string;
        timezone?: string;
      } = {};
      if (requestType === "permission") {
        const startAt = zonedDateTimeToIso(
          requestStartDate,
          requestStartTime,
          timezone,
        );
        const endAt = zonedDateTimeToIso(
          requestEndDate,
          requestEndTime,
          timezone,
        );
        if (Date.parse(endAt) <= Date.parse(startAt)) {
          throw new Error("وقت نهاية الإذن يجب أن يكون بعد وقت بدايته.");
        }
        permissionInterval = { startAt, endAt, timezone };
      }
      await createBackendRequest({
        employeeId: emp.id,
        employeeName: emp.name,
        jobNumber: emp.jobNumber,
        type: requestType,
        reason,
        startDate: isRangedRequest ? requestStartDate : undefined,
        endDate: isRangedRequest ? requestEndDate : undefined,
        ...permissionInterval,
      });
      setRequestSent(true);
      window.setTimeout(() => {
        setRequestSent(false);
        setShowRequest(false);
        setReason("");
        setRequestStartDate("");
        setRequestEndDate("");
        setRequestStartTime("09:00");
        setRequestEndTime("10:00");
      }, 1800);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "تعذر إرسال الطلب إلى الخادم.",
      );
    }
  };
  const openRequest = () => {
    setRequestType("permission");
    setReason("");
    setRequestStartDate(todayIso);
    setRequestEndDate(todayIso);
    setRequestStartTime("09:00");
    setRequestEndTime("10:00");
    setError(null);
    setRequestSent(false);
    setShowRequest(true);
  };
  if (!sessionKey) return null;
  if (loading)
    return (
      <Centered>
        <Brand />
        <div className="mt-5 font-bold">جارٍ تحميل بياناتك</div>
        <div className="text-xs text-muted-foreground mt-2">
          تتم مزامنة الجدول والحضور من الخادم.
        </div>
      </Centered>
    );
  if (error || !emp)
    return (
      <Centered>
        <Brand />
        <div className="mt-5 font-bold">تعذر تحميل بيانات الموظف</div>
        <div className="text-sm text-muted-foreground mt-2">
          {error || "لم يتم العثور على ملف الموظف."}
        </div>
        <button
          className="btn-primary mt-5 inline-flex w-full items-center justify-center gap-2"
          onClick={() => window.location.reload()}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          إعادة المحاولة
        </button>
      </Centered>
    );
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="employee-home-page mx-auto grid max-w-3xl gap-4">
        <section className="hud-card relative overflow-hidden p-5 sm:p-6 shadow-lg shadow-black/[0.04]">
          <div className="pointer-events-none absolute -left-16 -top-20 h-48 w-48 rounded-full bg-primary/[0.07] blur-3xl" />
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-14 w-14 rounded-2xl bg-primary/12 grid place-items-center border border-primary/25 shrink-0 overflow-hidden">
                {avatarSrc ? (
                  <img
                    src={avatarSrc}
                    alt={emp.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="text-primary font-black text-xl">
                    {emp.name.charAt(0) || "م"}
                  </span>
                )}
              </div>
              <div className="min-w-0">
                <div className="text-xs text-muted-foreground">مرحبًا بك</div>
                <div className="font-black text-base sm:text-lg leading-snug whitespace-normal break-words">
                  {emp.name}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  {emp.jobNumber} · {locationName}
                </div>
              </div>
            </div>
            <div className="text-left shrink-0">
              <div className="mono text-xl font-black tabular-nums">
                {normalizeDigits(
                  now.toLocaleTimeString("ar-EG", {
                    timeZone: systemTimeZone,
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                  }),
                )}
              </div>
              <div className="text-[10px] text-muted-foreground mt-1">
                {normalizeDigits(
                  now.toLocaleDateString("ar-EG", {
                    timeZone: systemTimeZone,
                    weekday: "short",
                    day: "2-digit",
                    month: "short",
                  }),
                )}
              </div>
            </div>
          </div>
          {(() => {
            const permissionEnd = activePermissionRequest?.endAt || null;
            let smartState: SmartCountdownState;

            if (activeLeave) {
              smartState = {
                kind: "leave",
                target: activeHrLeaveRequest
                  ? new Date(
                      activeHrLeaveRequest.effective_end_at ||
                        activeHrLeaveRequest.actual_return_at ||
                        activeHrLeaveRequest.end_at,
                    )
                  : leaveReturnPeriod?.start ?? null,
                badge: "إجازة معتمدة",
                title: activeHrLeaveRequest
                  ? "تنتهي الإجازة المعتمدة بعد:"
                  : "موعد عودتك إلى الدوام:",
                helper: activeHrLeaveRequest
                  ? `ينتهي طلب الإجازة المعتمد: ${formatDateTimeForEmployee(
                      new Date(
                        activeHrLeaveRequest.effective_end_at ||
                          activeHrLeaveRequest.actual_return_at ||
                          activeHrLeaveRequest.end_at,
                      ),
                    )}`
                  : leaveReturnPeriod?.start
                    ? `موعد العودة للعمل: ${formatDateTimeForEmployee(leaveReturnPeriod.start)}`
                    : "موعد العودة غير متاح في الجدول الحالي",
                tone: "purple",
              };
            } else if (activePermission) {
              smartState = {
                kind: "permission",
                target: permissionEnd ? new Date(permissionEnd) : null,
                badge: "إذن معتمد",
                title: "ينتهي الإذن بعد:",
                helper: permissionEnd
                  ? `موعد عودتك الساعة ${formatTime(permissionEnd)}`
                  : "وقت نهاية الإذن غير متاح في بيانات الطلب",
                tone: "cyan",
              };
            } else if (checkOut) {
              smartState = {
                kind: "completed",
                target: null,
                badge: "انصراف مسجّل",
                title: "اكتمل دوام اليوم",
                helper: `وقت تسجيل الانصراف: ${formatTime(checkOut.timestamp)}`,
                tone: "green",
              };
            } else if (currentDailyStatus?.status === "HOLIDAY") {
              smartState = {
                kind: "off",
                target: nextWorkPeriod?.start ?? null,
                badge: "عطلة رسمية",
                title: "موعد الدوام القادم بعد:",
                helper: nextWorkPeriod?.start
                  ? `يبدأ دوامك التالي ${formatDateTimeForEmployee(nextWorkPeriod.start)}`
                  : "لا يوجد موعد دوام قادم محدد في الجدول.",
                tone: "blue",
              };
            } else if (period.kind === "NOT_STARTED" && period.start) {
              smartState = {
                kind: "next",
                target: scheduleCountdown.target ?? period.start,
                badge: "موعد الدوام",
                title: "يبدأ دوامك بعد:",
                helper: `موعد بداية الدوام: ${formatDateTimeForEmployee(scheduleCountdown.target ?? period.start)}`,
                tone: "blue",
              };
            } else if (
              scheduleCountdown.kind === "WORK_END" &&
              period.isWorkDay &&
              period.start &&
              period.end &&
              now.getTime() >= period.start.getTime() &&
              now.getTime() < period.end.getTime()
            ) {
              smartState = {
                kind: "active",
                target: scheduleCountdown.target ?? period.end,
                badge: openSession ? "حضور مسجّل" : "الدوام جارٍ",
                title: "ينتهي دوامك بعد:",
                helper: openSession
                  ? `ينتهي دوامك الساعة ${formatTime(period.end.toISOString())}`
                  : "بدأ موعد الدوام، لكن لم يُسجّل حضورك بعد.",
                tone: openSession ? "green" : "amber",
              };
            } else if (scheduleCountdown.kind === "REST_UNTIL_MIDNIGHT") {
              smartState = {
                kind: "off",
                target: scheduleCountdown.target,
                badge: "راحة اليوم",
                title: "تنتهي راحة اليوم بعد:",
                helper: "يُحدَّث موعد الدوام التالي وفق الجدول المعتمد.",
                tone: "amber",
              };
            } else if (!schedule.isWorkDay) {
              smartState = {
                kind: "off",
                target: scheduleCountdown.target,
                badge: "راحة مجدولة",
                title: "موعد الدوام القادم بعد:",
                helper: scheduleCountdown.target
                  ? `يبدأ دوامك القادم ${formatDateTimeForEmployee(scheduleCountdown.target)}`
                  : schedule.detail || "لا يوجد موعد دوام قادم في الجدول.",
                tone: "amber",
              };
            } else if (period.kind === "INVALID" || scheduleCountdown.kind === "NONE") {
              smartState = {
                kind: "off",
                target: null,
                badge: "الجدول يحتاج مراجعة",
                title: "تعذّر تحديد موعد الدوام",
                helper: "يرجى مراجعة الإدارة لتحديث بيانات جدول الدوام.",
                tone: "amber",
              };
            } else {
              smartState = {
                kind: "next",
                target: scheduleCountdown.target ?? period.start,
                badge: "موعد قادم",
                title: "يبدأ دوامك بعد:",
                helper: scheduleCountdown.target
                  ? `موعد بداية الدوام: ${formatDateTimeForEmployee(scheduleCountdown.target)}`
                  : "موعد بداية الدوام وفق الجدول المعتمد.",
                tone: "blue",
              };
            }

            return <SmartCountdownPanel state={smartState} now={now} />;
          })()}
          {late > 0 && (
            <div className="mt-3 rounded-xl border border-border/70 bg-card/70 p-3 text-xs text-[hsl(var(--warning))]">
              تم رصد تأخر {normalizeDigits(String(late))} دقيقة عن بداية الفترة.
            </div>
          )}
        </section>
        {attendanceError && (
          <div
            className="rounded-xl border border-border/70 bg-card p-4 text-sm text-destructive"
            role="alert"
          >
            <div>{attendanceError}</div>
            <button
              type="button"
              className="btn-secondary mt-3"
              onClick={() => {
                setLoading(true);
                setAttendanceRetryCount((count) => count + 1);
              }}
            >
              إعادة محاولة تحميل سجل الحضور
            </button>
          </div>
        )}
        <section className="grid grid-cols-2 gap-2 sm:gap-3" aria-label="إجراءات الحضور والانصراف">
          <Link
            to="/employee/scan/check-in"
            aria-disabled={!canCheckIn}
            tabIndex={canCheckIn ? 0 : -1}
            onClick={(event) => {
              if (!canCheckIn) event.preventDefault();
            }}
            className={`employee-attendance-action employee-attendance-action--check-in ${canCheckIn ? "is-available" : "is-locked"}`}
          >
            <span className="employee-attendance-action__icon" aria-hidden="true">
              <AttendanceActionIcon direction="in" />
            </span>
            <span className="employee-attendance-action__copy">
              <span className="employee-attendance-action__title">تسجيل الحضور</span>
              <span className="employee-attendance-action__hint">
              {openSession
                ? "تم تسجيل حضورك · يمكنك الانصراف وفق الضوابط"
                : dailyAttendanceMode && !schedule.isWorkDay
                  ? "غير متاح خلال الراحة"
                : dailyAttendanceMode && !dailyAttendanceCheckpoint
                  ? "تعذّر تحديد وقت التسجيل اليومي · راجع الإدارة"
                  : dailyAttendanceMode && !dailyAttendanceWindowOpen
                    ? `يفتح التسجيل اليومي الساعة ${dailyAttendanceClock}`
                    : earlyCheckInWindowOpen
                      ? "التسجيل المبكر متاح الآن · تحقق الخادم عند المسح"
                      : canCheckIn
                        ? "متاح الآن · مسح رمز QR"
                        : period.kind === "INVALID"
                          ? "تعذّر تحديد موعد الدوام · راجع الإدارة"
                          : period.kind === "NOT_STARTED" && !attendancePolicy
                            ? "تعذّر تحديد موعد التسجيل المبكر · حاول لاحقًا"
                            : period.kind === "NOT_STARTED" && earlyCheckInOpensAt && now < earlyCheckInOpensAt
                              ? `يفتح التسجيل المبكر الساعة ${formatTime(earlyCheckInOpensAt.toISOString())}`
                              : period.kind === "NOT_STARTED"
                                ? "يبدأ التسجيل عند بداية الدوام"
                                : !schedule.isWorkDay
                                  ? "غير متاح خلال الراحة"
                                  : "تم تسجيل الحضور لهذه الفترة"}
              </span>
            </span>
          </Link>
          <Link
            to="/employee/scan/check-out"
            aria-disabled={!canCheckOut}
            tabIndex={canCheckOut ? 0 : -1}
            onClick={(event) => {
              if (!canCheckOut) event.preventDefault();
            }}
            className={`employee-attendance-action employee-attendance-action--check-out ${canCheckOut ? "is-available" : "is-locked"}`}
          >
            <span className="employee-attendance-action__icon" aria-hidden="true">
              <AttendanceActionIcon direction="out" />
            </span>
            <span className="employee-attendance-action__copy">
              <span className="employee-attendance-action__title">تسجيل الانصراف</span>
              <span className="employee-attendance-action__hint">
                {openSession
                  ? period.end && now.getTime() < period.end.getTime()
                  ? "وقت الانصراف يخضع لجدول الدوام"
                  : "امسح رمز QR لتسجيل الانصراف والتحقق من الموقع"
                : checkOut
                  ? "تم تسجيل الانصراف لهذه الفترة"
                  : "يفتح بعد تسجيل الحضور"}
              </span>
            </span>
          </Link>
        </section>
        <section className="hud-card min-w-0 p-3 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <div className="text-xs text-muted-foreground">ملخص اليوم</div>
              <div className="font-black mt-0.5">سجل العمل</div>
            </div>
            <span className="badge bg-secondary/70">اليوم</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Stat
              label="بداية العمل"
              value={checkIn ? formatTime(checkIn.timestamp) : "—"}
            />
            <Stat
              label="نهاية العمل"
              value={checkOut ? formatTime(checkOut.timestamp) : "—"}
            />
            <Stat
              label="مدة العمل"
              value={formatDurationMinutes(workedMinutes)}
            />
          </div>
        </section>
        <section className="hud-card p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <div className="text-xs text-muted-foreground">
                معلومات العمل
              </div>
              <div className="font-black mt-0.5">حالة العمل</div>
            </div>
            <span
              className={`badge ${schedule.isWorkDay && currentDailyStatus?.status !== "HOLIDAY" ? "bg-primary/15 text-primary" : "bg-accent/15 text-accent"}`}
            >
              {scheduleBadge}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <Row label="نوع العمل" value={isRotation ? "عمل تناوبي" : "عمل ثابت"} />
            <Row label="مدة العمل" value={shiftDurationLabel} />
            <Row
              label="ساعات العمل"
              value={shiftHoursLabel}
            />
            <Row label="الحالة اليوم" value={activeStatus.label} />
            <Row label="الموقع" value={locationName} />
            <Row label="جهاز التسجيل" value={emp.deviceLabel || "غير مرتبط"} />
          </div>
          <p className="mt-3 rounded-xl border border-border/60 bg-muted/40 px-3 py-2 text-xs leading-5 text-muted-foreground">
            {activeStatus.detail}
          </p>
        </section>
        <button
          onClick={openRequest}
          className="hud-card w-full p-4 text-right border-dashed hover:brightness-105"
        >
          <div className="flex items-center justify-between">
            <div>
              <div className="font-black text-accent">طلب استئذان أو إجازة</div>
              <div className="text-xs text-muted-foreground mt-1">
                إرسال طلب للإدارة
              </div>
            </div>
            <span
              className="employee-request-action__icon inline-flex h-14 w-14 sm:h-16 sm:w-16 shrink-0 items-center justify-center rounded-2xl bg-accent/12 text-accent"
              aria-hidden="true"
            >
              <svg
                viewBox="0 0 48 48"
                className="h-9 w-9 sm:h-10 sm:w-10"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                focusable="false"
              >
                <path d="M14 5.5h16a3 3 0 0 1 3 3v5.5" />
                <path d="M14 5.5a3 3 0 0 0-3 3v31a3 3 0 0 0 3 3h12" />
                <path d="M17 12h10M17 18h8" />
                <path d="M29 27.5h11a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H29a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3Z" />
                <path d="M30 24v6M39 24v6" />
                <path d="m29.5 35 3 3 6-6" />
              </svg>
            </span>
          </div>
        </button>
      </div>
      {showProfile && (
        <div
          className="fixed inset-0 z-[10000] bg-black/60 backdrop-blur-sm grid place-items-center p-4"
          role="presentation"
          onMouseDown={(e) => {
            if (e.currentTarget === e.target) setShowProfile(false);
          }}
        >
          <section
            className="hud-card w-full max-w-md p-5"
            role="dialog"
            aria-modal="true"
            aria-labelledby="employee-profile-dialog-title"
            tabIndex={-1}
          >
            <div className="flex items-center justify-between">
              <h2 id="employee-profile-dialog-title" className="font-black text-xl">الملف الشخصي</h2>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setShowProfile(false)}
                aria-label="إغلاق"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-5 flex items-center gap-4">
              <div className="h-20 w-20 rounded-2xl border border-primary/30 bg-primary/10 overflow-hidden grid place-items-center shrink-0">
                {avatarSrc ? (
                  <img
                    src={avatarSrc}
                    alt={emp.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="text-primary font-black text-2xl">
                    {emp.name.charAt(0) || "م"}
                  </span>
                )}
              </div>
              <div>
                <div className="font-black text-lg">{emp.name}</div>
                <div className="text-sm text-muted-foreground mt-1">
                  الرقم الوظيفي: {emp.jobNumber}
                </div>
              </div>
            </div>
            <Link
              to="/employee/profile"
              onClick={() => setShowProfile(false)}
              className="btn-primary w-full mt-5 text-center"
            >
              إدارة الملف الشخصي
            </Link>
            <Link
              to="/employee/history"
              onClick={() => setShowProfile(false)}
              className="btn-secondary w-full mt-2 text-center"
            >
              سجل عملي وطلباتي
            </Link>
          </section>
        </div>
      )}
      {showRequest && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm grid place-items-center p-4">
          <form
            onSubmit={sendRequest}
            className="hud-card w-full max-w-md p-5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs text-muted-foreground">الإدارة</div>
                <h2 className="font-black text-lg">طلب جديد</h2>
              </div>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setShowRequest(false)}
              >
                إغلاق
              </button>
            </div>
            <label className="block mt-4">
              <span className="text-xs font-semibold">نوع الطلب</span>
              <select
                className="input w-full mt-1"
                value={requestType}
                onChange={(e) => {
                  const value = e.target.value as RequestType;
                  setRequestType(value);
                  if (value === "permission" || value === "leave") {
                    if (!requestStartDate) setRequestStartDate(todayIso);
                    if (!requestEndDate)
                      setRequestEndDate(requestStartDate || todayIso);
                  }
                }}
              >
                <option value="permission">استئذان</option>
                <option value="leave">إجازة</option>
                <option value="checkout">انصراف مبكر</option>
              </select>
            </label>
            {isRangedRequest && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
                <label className="block">
                  <span className="text-xs font-semibold">
                    تاريخ بداية {requestType === "leave" ? "الإجازة" : "الإذن"}
                  </span>
                  <input
                    type="date"
                    className="input w-full mt-1"
                    value={requestStartDate}
                    min={todayIso}
                    onChange={(e) => {
                      const value = e.target.value;
                      setRequestStartDate(value);
                      if (!requestEndDate || requestEndDate < value)
                        setRequestEndDate(value);
                    }}
                    required
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-semibold">
                    تاريخ نهاية {requestType === "leave" ? "الإجازة" : "الإذن"}
                  </span>
                  <input
                    type="date"
                    className="input w-full mt-1"
                    value={requestEndDate}
                    min={requestStartDate || todayIso}
                    onChange={(e) => setRequestEndDate(e.target.value)}
                    required
                  />
                </label>
              </div>
            )}
            {requestType === "permission" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
                <label className="block">
                  <span className="text-xs font-semibold">وقت بداية الإذن</span>
                  <input
                    type="time"
                    className="input w-full mt-1"
                    value={requestStartTime}
                    onChange={(e) => setRequestStartTime(e.target.value)}
                    required
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-semibold">وقت نهاية الإذن</span>
                  <input
                    type="time"
                    className="input w-full mt-1"
                    value={requestEndTime}
                    onChange={(e) => setRequestEndTime(e.target.value)}
                    required
                  />
                </label>
                <p className="sm:col-span-2 text-[11px] text-muted-foreground">
                  تُفسَّر الأوقات وفق المنطقة الزمنية المعتمدة للمؤسسة، ولا يُعفى الموظف إلا من الجزء الذي يغطيه الإذن.
                </p>
              </div>
            )}
            {requestType === "checkout" && (
              <div className="mt-4 rounded-xl border border-border/50 bg-secondary/30 p-3 text-xs text-muted-foreground">
                الانصراف المبكر مرتبط بيوم الدوام الحالي ولا يحتاج إلى فترة
                متعددة الأيام.
              </div>
            )}
            <label className="block mt-4">
              <span className="text-xs font-semibold">السبب</span>
              <textarea
                className="input w-full mt-1 min-h-28"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
              />
            </label>
            <button className="btn-primary w-full mt-4" type="submit">
              {requestSent ? "تم إرسال الطلب" : "إرسال الطلب"}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen grid place-items-center px-5">
      <div className="hud-card w-full max-w-md p-7 text-center">{children}</div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-2xl bg-secondary/40 border border-border/40 p-2 text-center sm:p-3">
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className="mono mt-1 break-words text-xs font-black tabular-nums sm:text-sm">{value}</div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-2xl bg-secondary/30 border border-border/30 p-2 sm:p-3">
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className="mt-0.5 break-words font-semibold leading-5">{value}</div>
    </div>
  );
}
