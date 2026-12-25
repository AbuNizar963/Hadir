import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  CalendarDays,
  ShieldAlert,
  Clock3,
  UserCheck,
  UserX,
  Users,
  ClipboardCheck,
  Search,
} from "lucide-react";
import ManagerLayout from "@/components/layout/ManagerLayout";
import LoadFailureNotice from "@/components/LoadFailureNotice";
import type { DailyStatusRow } from "@/lib/dailyStatus";
import { getAttendanceCenter } from "@/lib/professionalAttendanceReport";
import { todayKey } from "@/lib/utils";
import { getSystemTimeZone } from "@/lib/systemTimezone";
import { getAttendanceStatusStyle } from "@/lib/attendanceStatus";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type Filter =
  | "all"
  | "present"
  | "absent"
  | "late"
  | "notStarted"
  | "rest"
  | "leave"
  | "permission"
  | "escaped";

type Tone =
  | "all"
  | "present"
  | "absent"
  | "late"
  | "rest"
  | "notStarted"
  | "leave"
  | "permission"
  | "escaped";

function statusLabel(row: DailyStatusRow) {
  switch (row.status) {
    case "PRESENT":
      return "حاضر";
    case "LATE":
      return "حضور متأخر";
    case "ABSENT":
      return "غائب";
    case "REST":
      return "يوم راحة مجدول";
    case "NOT_STARTED":
      return "لم يحِن موعد الدوام";
    case "LEAVE":
      return "إجازة معتمدة";
    case "PERMISSION":
      return "استئذان معتمد";
    case "ESCAPED":
      return "هارب من العمل دون إذن";
    case "HOLIDAY":
      return "عطلة رسمية";
    case "INVALID":
      return "خلل في جدول الدوام";
    default:
      return "غير محدد";
  }
}

function isNotStarted(row: DailyStatusRow) {
  return row.status === "NOT_STARTED";
}

function isReportableDailyRow(row: DailyStatusRow) {
  const status = String(row.status).toUpperCase();
  return status !== "REST" && status !== "HOLIDAY";
}

export default function ManagerDashboard() {
  const [rows, setRows] = useState<DailyStatusRow[]>([]);
  const [restRows, setRestRows] = useState<DailyStatusRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [retryVersion, setRetryVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const today = todayKey();

  useEffect(() => {
    let active = true;
    let inFlight = false;
    let queued = false;

    const load = async () => {
      if (!active) return;
      if (inFlight) {
        queued = true;
        return;
      }

      inFlight = true;
      queued = false;
      setRefreshing(true);

      try {
        const center = await getAttendanceCenter(today, today);
        if (!active) return;

        const employees = center.attendance?.employees || [];
        setRows(employees as DailyStatusRow[]);
        setRestRows((center.attendance?.restEmployees || []) as DailyStatusRow[]);
        setHasLoaded(true);
        setError(null);
        setLoading(false);
      } catch (err) {
        if (!active) return;

        setError(
          err instanceof Error ? err.message : "تعذر مزامنة حالة الدوام من D1",
        );
        setLoading(false);
      } finally {
        inFlight = false;
        if (active) setRefreshing(false);
        if (active && queued) {
          window.setTimeout(() => void load(), 0);
        }
      }
    };

    void load();

    const refresh = () => {
      if (document.visibilityState === "visible") {
        void load();
      }
    };

    // A realtime server message is exposed as cloud-data-changed. The generic
    // d1-view-changed event remains reserved for local D1-view mutations and
    // fallback/visibility refreshes, so this page listens to the actual server
    // event without creating a second D1 request for the same message.
    window.addEventListener("hadir:cloud-data-changed", refresh);
    window.addEventListener("hadir:d1-view-changed", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);

    return () => {
      active = false;
      window.removeEventListener("hadir:cloud-data-changed", refresh);
      window.removeEventListener("hadir:d1-view-changed", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [today, retryVersion]);

  // The central attendance engine owns the live state. Do not reinterpret
  // NOT_STARTED/ABSENT in the browser using a separate clock or timezone.
  const allCurrentRows = rows;
  const reportableRows = useMemo(
    () => allCurrentRows.filter(isReportableDailyRow),
    [allCurrentRows],
  );

  const presentIds = useMemo(
    () =>
      new Set(
        reportableRows
          .filter((row) => row.status === "PRESENT")
          .map((row) => row.employeeId),
      ),
    [reportableRows],
  );

  const lateIds = useMemo(
    () =>
      new Set(
        reportableRows
          .filter((row) => row.status === "LATE")
          .map((row) => row.employeeId),
      ),
    [reportableRows],
  );

  const absentIds = useMemo(
    () =>
      new Set(
        reportableRows
          .filter((row) => row.status === "ABSENT")
          .map((row) => row.employeeId),
      ),
    [reportableRows],
  );

  const restIds = useMemo(
    () => new Set(restRows.map((row) => row.employeeId)),
    [restRows],
  );

  const notStartedIds = useMemo(
    () =>
      new Set(reportableRows.filter(isNotStarted).map((row) => row.employeeId)),
    [reportableRows],
  );

  const leaveIds = useMemo(
    () =>
      new Set(
        reportableRows
          .filter((row) => row.status === "LEAVE")
          .map((row) => row.employeeId),
      ),
    [reportableRows],
  );

  const permissionIds = useMemo(
    () =>
      new Set(
        reportableRows
          .filter((row) => row.status === "PERMISSION")
          .map((row) => row.employeeId),
      ),
    [reportableRows],
  );

  const escapedIds = useMemo(
    () =>
      new Set(
        reportableRows
          .filter((row) => row.status === "ESCAPED")
          .map((row) => row.employeeId),
      ),
    [reportableRows],
  );

  const filteredRows = useMemo(() => {
    const sourceRows = filter === "rest" ? restRows : reportableRows;
    return sourceRows.filter((row) => {
      const id = row.employeeId;

      if (search && !row.employeeName.includes(search)) return false;
      if (filter === "present" && !presentIds.has(id)) return false;
      if (filter === "absent" && !absentIds.has(id)) return false;
      if (filter === "late" && !lateIds.has(id)) return false;
      if (filter === "notStarted" && !notStartedIds.has(id)) return false;
      if (filter === "rest" && !restIds.has(id)) return false;
      if (filter === "leave" && !leaveIds.has(id)) return false;
      if (filter === "permission" && !permissionIds.has(id)) return false;
      if (filter === "escaped" && !escapedIds.has(id)) return false;

      return true;
    });
  }, [
    restRows,
    reportableRows,
    search,
    filter,
    presentIds,
    absentIds,
    lateIds,
    notStartedIds,
    restIds,
    leaveIds,
    permissionIds,
    escapedIds,
  ]);

  const displayDate = useMemo(
    () => new Date(`${today}T12:00:00.000Z`),
    [today],
  );

  const filters: Array<[Filter, string]> = [
    ["all", "الكل"],
    ["present", "الحاضرون"],
    ["absent", "الغائبون"],
    ["late", "الحضور المتأخر"],
    ["notStarted", "لم يحِن موعد دوامهم"],
    ["rest", "أيام الراحة المجدولة"],
    ["leave", "الإجازات المعتمدة"],
    ["permission", "الاستئذانات المعتمدة"],
    ["escaped", "الهارب"],
  ];
  const retryLoad = () => {
    setError(null);
    if (!hasLoaded) setLoading(true);
    setRetryVersion((value) => value + 1);
  };

  return (
    <ManagerLayout
      title="لوحة القيادة"
      subtitle={displayDate.toLocaleDateString("ar-EG", {
        weekday: "long",
        day: "2-digit",
        month: "long",
        timeZone: "UTC",
      })}
    >
      {error ? (
        <LoadFailureNotice
          className="mb-6"
          title={hasLoaded ? "تعذر تحديث بيانات الحضور" : "تعذر تحميل بيانات الحضور"}
          description={
            hasLoaded
              ? `تعذر تحديث الحالة؛ المعروض هو آخر بيانات نجح تحميلها. ${error}`
              : `لم يتم تحميل قائمة الموظفين، لذلك لا يمكن اعتبارها فارغة. ${error}`
          }
          onRetry={retryLoad}
          retrying={refreshing}
        />
      ) : null}

      {hasLoaded && <section
        className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4"
        aria-label="حالات الدوام"
      >
        <StatusShortcut
          label="موظفو تقرير اليوم"
          value={reportableRows.length}
          icon={<Users className="h-5 w-5" aria-hidden="true" />}
          tone="all"
          onClick={() => setFilter("all")}
          active={filter === "all"}
        />
        <StatusShortcut
          label="الحضور"
          value={presentIds.size}
          icon={<UserCheck className="h-5 w-5" aria-hidden="true" />}
          tone="present"
          onClick={() => setFilter("present")}
          active={filter === "present"}
        />
        <StatusShortcut
          label="الغياب"
          value={absentIds.size}
          icon={<UserX className="h-5 w-5" aria-hidden="true" />}
          tone="absent"
          onClick={() => setFilter("absent")}
          active={filter === "absent"}
        />
        <StatusShortcut
          label="المتأخرون"
          value={lateIds.size}
          icon={<Clock3 className="h-5 w-5" aria-hidden="true" />}
          tone="late"
          onClick={() => setFilter("late")}
          active={filter === "late"}
        />
        <StatusShortcut
          label="الراحة خارج التقرير"
          value={restIds.size}
          icon={<CalendarDays className="h-5 w-5" aria-hidden="true" />}
          tone="rest"
          onClick={() => setFilter("rest")}
          active={filter === "rest"}
        />
        <StatusShortcut
          label="لم يبدأ"
          value={notStartedIds.size}
          icon={<Clock3 className="h-5 w-5" aria-hidden="true" />}
          tone="notStarted"
          onClick={() => setFilter("notStarted")}
          active={filter === "notStarted"}
        />
        <StatusShortcut
          label="الإجازات"
          value={leaveIds.size}
          icon={<CalendarDays className="h-5 w-5" aria-hidden="true" />}
          tone="leave"
          onClick={() => setFilter("leave")}
          active={filter === "leave"}
        />
        <StatusShortcut
          label="الاستئذان"
          value={permissionIds.size}
          icon={<ClipboardCheck className="h-5 w-5" aria-hidden="true" />}
          tone="permission"
          onClick={() => setFilter("permission")}
          active={filter === "permission"}
        />
        <StatusShortcut
          label="الهاربون"
          value={escapedIds.size}
          icon={<ShieldAlert className="h-5 w-5" aria-hidden="true" />}
          tone="escaped"
          onClick={() => setFilter("escaped")}
          active={filter === "escaped"}
        />
      </section>}

      <section className="hud-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold">حالة الموظفين الحالية</div>
            <div className="mt-1 text-xs text-muted-foreground">
              المصدر: محرك الحضور المركزي · daily-status · {getSystemTimeZone()}
            </div>
          </div>
        </div>

        <div className="mb-4 grid gap-2 sm:grid-cols-[minmax(220px,280px)_minmax(0,1fr)]">
          <Select
            value={filter}
            onValueChange={(value) => setFilter(value as Filter)}
          >
            <SelectTrigger
              id="attendance-status-filter"
              aria-label="تصفية الموظفين حسب الحالة"
              className="h-10 w-full rounded-lg border bg-secondary/50 text-sm"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent dir="rtl">
              {filters.map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="relative">
            <Search
              className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="بحث باسم الموظف"
              aria-label="بحث باسم الموظف"
              className="h-10 w-full rounded-lg border bg-secondary/50 py-1.5 pl-3 pr-9 text-sm"
            />
          </div>
        </div>

        {loading ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            جاري مزامنة الحالة الحالية من D1…
          </div>
        ) : error && !hasLoaded ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            تعذر تحميل قائمة الموظفين؛ أعد المحاولة من التنبيه أعلاه.
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            لا توجد نتائج مطابقة.
          </div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {filteredRows.map((row) => (
              <EmployeeRow key={row.employeeId} row={row} />
            ))}
          </div>
        )}
      </section>
    </ManagerLayout>
  );
}

const EmployeeRow = memo(function EmployeeRow({
  row,
}: {
  row: DailyStatusRow;
}) {
  const status = statusLabel(row);
  const statusStyle = getAttendanceStatusStyle(row.status);

  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
      <div className="min-w-0">
        <span className="block truncate font-semibold" title={row.employeeName}>
          {row.employeeName}
        </span>
        <span className="mt-0.5 block text-[10px] opacity-70">
          {(() => {
            const scheduleType = String(row.scheduleType || "").trim().toUpperCase();
            if (scheduleType === "ROTATION") return "تناوبي";
            if (scheduleType === "ADMIN" || scheduleType === "FIXED") return "ثابت";
            if (scheduleType === "UNVERIFIED") return "غير موثق";
            return "نوع الدوام غير محدد";
          })()}
          {row.jobNumber ? ` · ${row.jobNumber}` : ""}
        </span>
      </div>
      <span className="shrink-0 px-1 py-1 text-[11px] font-bold" style={statusStyle}>
        {status}
      </span>
    </div>
  );
});

function StatusShortcut({
  label,
  value,
  icon,
  tone,
  onClick,
  active,
}: {
  label: string;
  value: number;
  icon: ReactNode;
  tone: Tone;
  onClick: () => void;
  active: boolean;
}) {
  const statusForTone: Record<Exclude<Tone, "all">, string> = {
    present: "PRESENT",
    absent: "ABSENT",
    late: "LATE",
    rest: "REST",
    notStarted: "NOT_STARTED",
    leave: "LEAVE",
    permission: "PERMISSION",
    escaped: "ESCAPED",
  };
  const semanticStyle =
    tone === "all" ? undefined : getAttendanceStatusStyle(statusForTone[tone]);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`hud-card flex min-h-[116px] items-center justify-between gap-3 p-4 text-center transition-all hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${tone === "all" ? "border-border bg-secondary/30 text-foreground" : ""} ${
        active ? "ring-2 ring-primary/40" : ""
      }`}
    >
      <span
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-secondary/50"
        style={semanticStyle}
        aria-hidden="true"
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-bold">{label}</span>
        <span className="mt-1 block text-2xl font-black mono">{value}</span>
        <span className="mt-1 block text-[10px] font-semibold opacity-70">
          عرض القائمة
        </span>
      </span>
    </button>
  );
}
