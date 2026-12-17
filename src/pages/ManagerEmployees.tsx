import { getBackendApiUrl } from "@/lib/apiUrl";
import { lazy, memo, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  CalendarPlus,
  FileClock,
  Star,
  LogIn,
  LogOut,
  Footprints,
  Pencil,
  Trash2,
  Smartphone,
  RotateCcw,
  AlertTriangle,
} from "lucide-react";
import ManagerLayout from "@/components/layout/ManagerLayout";
const SmartEmployeeImport = lazy(
  () => import("@/components/employees/SmartEmployeeImport"),
);
import { toast } from "@/components/system/ToastProvider";
import {
  backendEnabled,
  createBackendEmployee,
  createBackendEscapeEvent,
  deleteBackendEmployee,
  getBackendEmployees,
  getBackendEscapeEvents,
  getBackendLocations,
  getBackendSettings,
  resetBackendEmployeeDevice,
  updateBackendEmployee,
} from "@/lib/backend";
import { getEmployees, saveEmployees, getSettings } from "@/lib/storage";
import { generateId } from "@/lib/utils";
import { hash } from "@/lib/hash";
import type { Employee, EscapeEvent, Location, ScheduleType } from "@/types";
import { summarizeEmployeeConfigurationHealth } from "@/lib/employeeConfigurationHealth";
import { normalizeRotationDaysOff } from "@/lib/employee-schedule";
import {
  getSystemTimeZone,
  zonedDateTimeToIso,
} from "@/lib/systemTimezone";
type FormState = {
  name: string;
  jobNumber: string;
  phone: string;
  pin: string;
  status: Employee["status"];
  scheduleType: ScheduleType;
  workStartTime: string;
  workEndTime: string;
  grace: string;
  earlyCheckoutGrace: string;
  jobRole: string;
  workDays: number[];
  rotationDaysOn: number;
  rotationDaysOff: number;
  rotationStartDate: string;
  rotationDailyAttendanceEnabled: boolean;
  rotationDailyAttendanceTime: string;
  rotationDailyAttendanceGraceMinutes: string;
  locationId: string;
  organizationId: string;
  branchId: string;
  departmentId: string;
  specialties: string;
};
const emptyForm: FormState = {
  name: "",
  jobNumber: "",
  phone: "",
  pin: "",
  status: "active",
  scheduleType: "ADMIN",
  workStartTime: "",
  workEndTime: "",
  grace: "",
  earlyCheckoutGrace: "",
  jobRole: "",
  workDays: [0, 1, 2, 3, 4],
  rotationDaysOn: 7,
  rotationDaysOff: 7,
  rotationStartDate: "",
  rotationDailyAttendanceEnabled: false,
  rotationDailyAttendanceTime: "12:00",
  rotationDailyAttendanceGraceMinutes: "",
  locationId: "",
  organizationId: "",
  branchId: "",
  departmentId: "",
  specialties: "",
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
const rotationDays = Array.from({ length: 31 }, (_, i) => i + 1);
const isValidClockTime = (value: string) =>
  /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
function initials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((x) => x[0])
      .join("") || "م"
  );
}
function isUnspecifiedSpecialty(value: unknown): boolean {
  return String(value || "").trim().toLocaleLowerCase() === "general";
}

function formFrom(e: Employee): FormState {
  return {
    name: e.name,
    jobNumber: e.jobNumber,
    phone: e.phone || "",
    pin: "",
    status: e.status,
    scheduleType: e.scheduleType || "ADMIN",
    workStartTime: e.workStartTime || "",
    workEndTime: e.workEndTime || "",
    grace: e.gracePeriodMinutes == null ? "" : String(e.gracePeriodMinutes),
    earlyCheckoutGrace:
      e.earlyCheckoutGraceMinutes == null
        ? ""
        : String(e.earlyCheckoutGraceMinutes),
    jobRole: e.jobRole || "",
    workDays: e.workDays || [0, 1, 2, 3, 4],
    rotationDaysOn: e.rotationDaysOn ?? 7,
    rotationDaysOff: e.rotationDaysOff ?? 7,
    rotationStartDate: e.rotationStartDate || "",
    rotationDailyAttendanceEnabled: Boolean(e.rotationDailyAttendanceEnabled),
    rotationDailyAttendanceTime: e.rotationDailyAttendanceTime || "12:00",
    rotationDailyAttendanceGraceMinutes:
      e.rotationDailyAttendanceGraceMinutes == null
        ? ""
        : String(e.rotationDailyAttendanceGraceMinutes),
    locationId: e.locationId || "",
    organizationId: e.organizationId || "",
    branchId: e.branchId || "",
    departmentId: e.departmentId || "",
    specialties: (e.specialties || []).filter((value) => !isUnspecifiedSpecialty(value)).join(", "),
  };
}
function CompanySpecialtySelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [options, setOptions] = useState<string[]>(
    () => (getSettings().specialties || []).filter((item) => !isUnspecifiedSpecialty(item)),
  );
  const current = isUnspecifiedSpecialty(value) ? "" : value.trim();
  useEffect(() => {
    let alive = true;
    getBackendSettings()
      .then((remote) => {
        const remoteItems = Array.isArray(remote?.specialties)
          ? remote.specialties
              .map(String)
              .map((x) => x.trim())
              .filter((x) => Boolean(x) && !isUnspecifiedSpecialty(x))
          : [];
        if (alive && remoteItems.length)
          setOptions(Array.from(new Set(remoteItems)));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const merged =
    current && !options.includes(current) ? [current, ...options] : options;
  return (
    <select
      value={current}
      onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
    >
      <option value="">غير محدد</option>
      {merged.map((item) => (
        <option key={item} value={item}>
          {item}
        </option>
      ))}
    </select>
  );
}
function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-xs font-semibold text-foreground/80">
        {label}
      </span>
      {children}
      {hint && (
        <span className="mt-1 block text-[11px] text-muted-foreground">
          {hint}
        </span>
      )}
    </label>
  );
}
function EmployeeCardBase({
  e,
  location,
  canManage,
  escapeStatus,
  onEdit,
  onRemove,
  onRestore,
  onReset,
  onDirect,
  onCheckout,
  onWorkforceUpdate,
  isOwner,
  onEscape,
  onReturn,
  onRequest,
}: {
  e: Employee;
  location?: Location;
  canManage: boolean;
  escapeStatus: "escaped" | "returned" | "none";
  onEdit: (e: Employee) => void;
  onRemove: (e: Employee) => void;
  onRestore: (e: Employee) => void;
  onReset: (e: Employee) => void;
  onDirect: (e: Employee) => void;
  onCheckout: (e: Employee) => void;
  onWorkforceUpdate: (
    e: Employee,
    patch: {
      isVip?: boolean;
      autoCheckIn?: boolean;
      autoCheckOut?: boolean;
    },
  ) => void;
  isOwner: boolean;
  onEscape: (e: Employee) => void;
  onReturn: (e: Employee) => void;
  onRequest: (e: Employee, type: "permission" | "leave") => void;
}) {
  const rotation = e.scheduleType === "ROTATION";
  const dotClass =
    escapeStatus === "escaped"
      ? "bg-destructive"
      : e.status !== "active"
        ? "bg-destructive"
        : e.deviceId
          ? "bg-primary"
          : "bg-[hsl(var(--warning))]";
  const dotStatus =
    escapeStatus === "escaped"
      ? "danger"
      : e.status !== "active"
        ? "danger"
        : e.deviceId
          ? "online"
          : "warning";
  return (
    <article className="rounded-2xl border border-border/70 bg-card/60 p-3 shadow-sm transition hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-lg">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {e.avatar ? (
            <img
              src={e.avatar}
              alt=""
              className="h-10 w-10 rounded-xl border border-primary/20 object-cover"
            />
          ) : (
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-sm font-black text-primary">
              {initials(e.name)}
            </div>
          )}
          <div className="min-w-0">
            <h3 className="truncate text-sm font-black">{e.name}</h3>
            <div className="mono mt-0.5 text-[11px] text-muted-foreground">
              {e.jobNumber}
            </div>
            {e.jobRole && (
              <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                {e.jobRole}
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <span
            className={`live-status-dot ${dotClass}`}
            data-status={dotStatus}
            title={
              escapeStatus === "escaped"
                ? "هارب"
                : e.status !== "active"
                  ? "موقوف"
                  : e.deviceId
                    ? "نشط ومرتبط بالجهاز"
                    : "نشط وغير مرتبط"
            }
          />
          <span
            className={`rounded-full border border-border/70 bg-secondary/60 px-2 py-1 text-[10px] font-bold ${e.status === "active" ? "text-primary" : "text-destructive"}`}
          >
            {e.status === "active" ? "فعال" : e.status === "inactive" ? "مؤرشف" : "موقوف"}
          </span>
          {e.isVip && (
            <span className="rounded-full border border-border/70 bg-secondary/60 px-2 py-1 text-[10px] font-black text-amber-600 dark:text-amber-300">
              ★ VIP
            </span>
          )}
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-1.5 text-[11px]">
        <div className="rounded-xl border border-border/60 bg-background/30 p-2.5">
          <span className="text-muted-foreground">الدوام</span>
          <div className="mt-0.5 font-bold">
            {rotation ? "تناوبي" : "إداري"}
          </div>
        </div>
        <div className="rounded-xl border border-border/60 bg-background/30 p-2.5">
          <span className="text-muted-foreground">الموقع</span>
          <div className="mt-0.5 truncate font-bold">
            {location?.name || "المقر الرئيسي"}
          </div>
        </div>
        <div className="rounded-xl border border-border/60 bg-background/30 p-2.5">
          <span className="text-muted-foreground">الوقت</span>
          <div className="mono mt-0.5 font-bold">
            {rotation
              ? `${e.rotationDaysOn ?? 0} عمل / ${e.rotationDaysOff ?? 0} راحة`
              : `${e.workStartTime || "--:--"} → ${e.workEndTime || "--:--"}`}
          </div>
        </div>
        <div className="rounded-xl border border-border/60 bg-background/30 p-2.5">
          <span className="text-muted-foreground">الحالة الميدانية</span>
          <div
            className={`mt-0.5 font-bold ${escapeStatus === "escaped" ? "text-destructive" : "text-primary"}`}
          >
            {escapeStatus === "escaped"
              ? "هارب من العمل دون إذن"
              : escapeStatus === "returned"
                ? "عاد للعمل"
                : "طبيعي"}
          </div>
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
        <span>التأخير: {e.gracePeriodMinutes ?? 0} دقيقة</span>
        <span>
          {e.earlyCheckoutGraceMinutes
            ? `الانصراف المبكر: ${e.earlyCheckoutGraceMinutes} دقيقة`
            : "الانصراف المبكر: بعد انتهاء الدوام"}
        </span>
      </div>
      <div className="mt-3 flex items-center gap-2 rounded-xl border border-border/60 bg-background/20 p-2.5">
        <button
          type="button"
          disabled={!isOwner}
          onClick={() => {
            const enabled = !e.isVip;
            onWorkforceUpdate(e, {
              isVip: enabled,
              autoCheckIn: enabled,
              autoCheckOut: enabled,
            });
          }}
          className={`inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/70 bg-secondary/40 px-2.5 text-[11px] font-black transition ${e.isVip ? "text-amber-600 dark:text-amber-300" : "text-muted-foreground hover:bg-secondary"}`}
          title={
            e.isVip
              ? "VIP: التحضير والانصراف التلقائيان مفعّلان"
              : "تفعيل VIP مع التحضير والانصراف التلقائيين"
          }
        >
          <Star className="h-3.5 w-3.5" aria-hidden="true" />
          <span>VIP</span>
        </button>
        <span className="text-[10px] text-muted-foreground">
          {e.isVip ? "تحضير + انصراف تلقائي" : "تشغيل تلقائي عند التفعيل"}
        </span>
      </div>
      <div className="mt-3 grid grid-cols-4 gap-1.5 sm:grid-cols-8">
        {canManage && e.status === "active" && (
          <button
            type="button"
            className="inline-flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-1 text-[9px] font-bold transition active:scale-95 disabled:opacity-50 border-sky-500/30 bg-sky-500/5 text-sky-700 hover:bg-sky-500/10 dark:text-sky-300"
            onClick={() => onRequest(e, "permission")}
            title="إذن"
            aria-label="إذن"
          >
            <FileClock className="h-4 w-4" aria-hidden="true" />
            <span>إذن</span>
          </button>
        )}
        {canManage && e.status === "active" && (
          <button
            type="button"
            className="inline-flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-1 text-[9px] font-bold transition active:scale-95 disabled:opacity-50 border-violet-500/30 bg-violet-500/5 text-violet-700 hover:bg-violet-500/10 dark:text-violet-300"
            onClick={() => onRequest(e, "leave")}
            title="إجازة"
            aria-label="إجازة"
          >
            <CalendarPlus className="h-4 w-4" aria-hidden="true" />
            <span>إجازة</span>
          </button>
        )}
        {isOwner && e.status === "active" && (
          <button
            type="button"
            className="inline-flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-1 text-[9px] font-bold transition active:scale-95 disabled:opacity-50 border-emerald-500/30 bg-emerald-500/5 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
            onClick={() => onDirect(e)}
            title="تحضير مباشر"
            aria-label="تحضير مباشر"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            <span>تحضير</span>
          </button>
        )}
        {isOwner && e.status === "active" && (
          <button
            type="button"
            className="inline-flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-1 text-[9px] font-bold transition active:scale-95 disabled:opacity-50 border-orange-500/30 bg-orange-500/5 text-orange-700 hover:bg-orange-500/10 dark:text-orange-300"
            onClick={() => onCheckout(e)}
            title="انصراف مباشر"
            aria-label="انصراف مباشر"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>انصراف</span>
          </button>
        )}
        {canManage && e.status === "active" && escapeStatus !== "escaped" && (
          <button
            type="button"
            className="inline-flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-1 text-[9px] font-bold transition active:scale-95 disabled:opacity-50 border-destructive/30 bg-destructive/5 text-destructive hover:bg-destructive/10"
            onClick={() => onEscape(e)}
            title="هروب"
            aria-label="هروب"
          >
            <Footprints className="h-4 w-4" aria-hidden="true" />
            <span>هروب</span>
          </button>
        )}
        {canManage && escapeStatus === "escaped" && (
          <button
            type="button"
            className="inline-flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-1 text-[9px] font-bold transition active:scale-95 disabled:opacity-50 border-primary/30 bg-primary/5 text-primary hover:bg-primary/10"
            onClick={() => onReturn(e)}
            title="إلغاء الهروب / عاد"
            aria-label="إلغاء الهروب / عاد"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            <span>عودة</span>
          </button>
        )}
        {canManage && e.status !== "active" && (
          <button
            type="button"
            className="inline-flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-1 text-[9px] font-bold transition active:scale-95 disabled:opacity-50 border-emerald-500/30 bg-emerald-500/5 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
            onClick={() => onRestore(e)}
            title="إعادة الموظف إلى العمل مع الاحتفاظ بسجله السابق"
            aria-label="إعادة الموظف إلى العمل"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            <span>إعادة للعمل</span>
          </button>
        )}
        {canManage && (
          <button
            type="button"
            className="inline-flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-1 text-[9px] font-bold transition active:scale-95 disabled:opacity-50 border-border/70 bg-secondary/30 text-foreground hover:bg-secondary"
            onClick={() => onEdit(e)}
            title="تعديل"
            aria-label="تعديل"
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
            <span>تعديل</span>
          </button>
        )}
        {canManage && (
          <button
            type="button"
            className="inline-flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-1 text-[9px] font-bold transition active:scale-95 disabled:opacity-50 border-destructive/20 bg-destructive/5 text-destructive hover:bg-destructive/10"
            onClick={() => onRemove(e)}
            title="أرشفة الموظف مع الاحتفاظ بسجله"
            aria-label="أرشفة الموظف"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span>أرشفة</span>
          </button>
        )}
        {e.deviceId && (
          <button
            type="button"
            className="inline-flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-1 text-[9px] font-bold transition active:scale-95 disabled:opacity-50 border-border/70 bg-secondary/20 text-muted-foreground hover:bg-secondary"
            onClick={() => onReset(e)}
            title="فك ربط الهاتف"
            aria-label="فك ربط الهاتف"
          >
            <Smartphone className="h-4 w-4" aria-hidden="true" />
            <span>الجهاز</span>
          </button>
        )}
      </div>
    </article>
  );
}
const EmployeeCard = memo(
  EmployeeCardBase,
  (a, b) =>
    a.canManage === b.canManage &&
    a.escapeStatus === b.escapeStatus &&
    a.onRestore === b.onRestore &&
    a.location?.name === b.location?.name &&
    a.e.id === b.e.id &&
    a.e.name === b.e.name &&
    a.e.jobNumber === b.e.jobNumber &&
    a.e.jobRole === b.e.jobRole &&
    a.e.status === b.e.status &&
    a.e.scheduleType === b.e.scheduleType &&
    a.e.workStartTime === b.e.workStartTime &&
    a.e.workEndTime === b.e.workEndTime &&
    a.e.rotationDaysOn === b.e.rotationDaysOn &&
    a.e.rotationDaysOff === b.e.rotationDaysOff &&
    a.e.deviceId === b.e.deviceId &&
    a.e.isVip === b.e.isVip &&
    a.e.autoCheckIn === b.e.autoCheckIn &&
    a.e.autoCheckOut === b.e.autoCheckOut &&
    a.e.gracePeriodMinutes === b.e.gracePeriodMinutes &&
    a.e.earlyCheckoutGraceMinutes === b.e.earlyCheckoutGraceMinutes &&
    JSON.stringify(a.e.specialties) === JSON.stringify(b.e.specialties) &&
    a.e.avatar === b.e.avatar,
);
export default function ManagerEmployees() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [locations, setLocations] = useState<Location[]>(
    () => getSettings().locations || [],
  );
  const [orgRefs, setOrgRefs] = useState<{ organizations: Array<{id:string;name:string}>; branches: Array<{id:string;organizationId:string;name:string}>; departments: Array<{id:string;organizationId:string;branchId?:string|null;name:string}> }>({ organizations: [], branches: [], departments: [] });
  const [escapeEvents, setEscapeEvents] = useState<EscapeEvent[]>([]);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [visibleEmployeeCount, setVisibleEmployeeCount] = useState(18);
  const [visibleArchivedCount, setVisibleArchivedCount] = useState(12);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<
    "all" | "active" | "suspended"
  >("all");
  const [scheduleFilter, setScheduleFilter] = useState<
    "all" | "ADMIN" | "ROTATION"
  >("all");
  const [role, setRole] = useState("manager");
  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [requestDialog, setRequestDialog] = useState<{
    employee: Employee;
    type: "permission" | "leave";
  } | null>(null);
  const [requestStartDate, setRequestStartDate] = useState("");
  const [requestEndDate, setRequestEndDate] = useState("");
  const [requestStartTime, setRequestStartTime] = useState("09:00");
  const [requestEndTime, setRequestEndTime] = useState("10:00");
  const [requestReason, setRequestReason] = useState("");
  const [requestSaving, setRequestSaving] = useState(false);
  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    const supplementalLoadWarnings: string[] = [];
    try {
      if (backendEnabled) {
        try {
          const token = localStorage.getItem("hadir.api.token.admin") || "";
          const api = getBackendApiUrl();
          const ref = await fetch(`${api}/api/organizational-reference`, { headers: { Authorization: `Bearer ${token}` } });
          if (ref.ok) setOrgRefs(await ref.json());
        } catch { /* older deployments may not expose references yet */ }
      }
      const rows = backendEnabled
        ? await getBackendEmployees()
        : getEmployees();
      let next = Array.isArray(rows) ? rows : [];
      if (backendEnabled) {
        try {
          const token = localStorage.getItem("hadir.api.token.admin") || "";
          const api = getBackendApiUrl();
          const response = await fetch(
            `${api}/api/manager/workforce-controls`,
            {
              headers: {
                authorization: `Bearer ${token}`,
                "content-type": "application/json",
              },
              credentials: "include",
              cache: "no-store",
            },
          );
          const controls = await response.json().catch(() => []);
          if (response.ok && Array.isArray(controls)) {
            const byId = new Map(
              controls.map((control: any) => [String(control.id), control]),
            );
            next = next.map((employee) => {
              const control = byId.get(String(employee.id));
              if (!control) return employee;
              return {
                ...employee,
                isVip: Boolean(control.isVip),
                autoCheckIn: Boolean(control.autoCheckIn),
                autoCheckOut: Boolean(control.autoCheckOut),
              };
            });
          }
          const policyResponse = await fetch(
            `${api}/api/employee-checkout-policies`,
            {
              headers: {
                authorization: `Bearer ${token}`,
                "content-type": "application/json",
              },
              credentials: "include",
              cache: "no-store",
            },
          );
          const policies = await policyResponse.json().catch(() => []);
          if (policyResponse.ok && Array.isArray(policies)) {
            const byId = new Map(
              policies.map((policy: any) => [
                String(policy.id),
                Number(policy.earlyCheckoutMinutes) || 0,
              ]),
            );
            next = next.map((employee) => ({
              ...employee,
              earlyCheckoutGraceMinutes:
                byId.get(String(employee.id)) ??
                employee.earlyCheckoutGraceMinutes ??
                0,
            }));
          }
        } catch {
          supplementalLoadWarnings.push("تعذر تحديث ضوابط وسياسات الموظفين.");
        }
      }
      setEmployees((prev) =>
        JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
      );
      if (backendEnabled) {
        try {
          const nextLocations = await getBackendLocations("admin");
          setLocations((prev) =>
            JSON.stringify(prev) === JSON.stringify(nextLocations)
              ? prev
              : nextLocations,
          );
        } catch {
          supplementalLoadWarnings.push("تعذر تحديث قائمة مواقع العمل.");
        }
        try {
          const nextEscapes = await getBackendEscapeEvents(undefined, 2000);
          setEscapeEvents((prev) =>
            JSON.stringify(prev) === JSON.stringify(nextEscapes)
              ? prev
              : nextEscapes,
          );
        } catch {
          supplementalLoadWarnings.push("تعذر تحديث سجل الاستثناءات.");
        }
      }
      setError(
        supplementalLoadWarnings.length
          ? "تم تحميل الموظفين، لكن " + supplementalLoadWarnings.join(" و")
          : null,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "تعذر تحميل الموظفين من النظام.",
      );
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load(true);
    try {
      const raw = localStorage.getItem("hadir.manager_session");
      const s = raw ? JSON.parse(raw) : null;
      if (s?.role) setRole(String(s.role));
    } catch {
      // A malformed or unavailable local session hint must not replace backend authorization.
    }
    let disposed = false;
    let refreshTimer: number | undefined;
    const scheduleRefresh = () => {
      if (disposed || document.visibilityState === "hidden") return;
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        void load(false);
      }, 250);
    };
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
      if (document.visibilityState === "visible") void load(false);
    }, 120000);
    return () => {
      disposed = true;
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
  }, [load]);
  const setField = useCallback(
    <K extends keyof FormState>(key: K, value: FormState[K]) =>
      setForm((v) => ({ ...v, [key]: value })),
    [],
  );
  const toggleDay = (day: number) =>
    setForm((v) => ({
      ...v,
      workDays: v.workDays.includes(day)
        ? v.workDays.filter((x) => x !== day)
        : [...v.workDays, day].sort(),
    }));
  const canManage = role === "owner" || role === "manager";
  const isOwner = role === "owner";
  const canAdd = canManage;
  const escapeStatusByEmployee = useMemo(() => {
    const latestByEmployee = new Map<string, "escaped" | "returned">();
    for (const event of escapeEvents) {
      if (!latestByEmployee.has(event.employeeId)) {
        latestByEmployee.set(event.employeeId, event.status);
      }
    }
    return latestByEmployee;
  }, [escapeEvents]);
  const escapeStatusFor = useCallback(
    (employeeId: string): "escaped" | "returned" | "none" =>
      escapeStatusByEmployee.get(employeeId) || "none",
    [escapeStatusByEmployee],
  );
  const changeEscape = async (e: Employee, status: "escaped" | "returned") => {
    const verb = status === "escaped" ? "تسجيل هروب" : "تسجيل عودة";
    const reason = window.prompt(
      `${verb} للموظف «${e.name}». اكتب السبب إن وجد:`,
    );
    if (reason === null) return;
    setError(null);
    try {
      const created = await createBackendEscapeEvent({
        employeeId: e.id,
        status,
        reason,
      });
      setEscapeEvents((prev) => [
        created.event,
        ...prev.filter((x) => x.employeeId !== e.id),
      ]);
      await load(false);
      toast.success(
        status === "escaped" ? "تم تسجيل هروب الموظف" : "تم تسجيل عودة الموظف",
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : `تعذر ${verb}.`;
      setError(message);
      toast.error(verb, message);
    }
  };
  const openAdminEmployeeRequest = (
    e: Employee,
    type: "permission" | "leave",
  ) => {
    if (!canManage || e.status !== "active") return;
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: getSystemTimeZone(),
    }).format(new Date());
    setRequestDialog({ employee: e, type });
    setRequestStartDate(today);
    setRequestEndDate(today);
    setRequestStartTime("09:00");
    setRequestEndTime("10:00");
    setRequestReason("");
    setError(null);
  };
  const createAdminEmployeeRequest = async () => {
    if (
      !requestDialog ||
      !canManage ||
      requestDialog.employee.status !== "active"
    )
      return;
    const label = requestDialog.type === "permission" ? "استئذان" : "إجازة";
    if (!requestStartDate || !requestEndDate) {
      const message = `حدد تاريخ بداية ونهاية ${label}.`;
      setError(message);
      toast.warning(message);
      return;
    }
    if (requestEndDate < requestStartDate) {
      const message = "تاريخ النهاية يجب أن يكون مساويًا أو بعد تاريخ البداية.";
      setError(message);
      toast.warning(message);
      return;
    }
    setRequestSaving(true);
    setError(null);
    try {
      const token = localStorage.getItem("hadir.api.token.admin") || "";
      const api = getBackendApiUrl();
      const response = await fetch(`${api}/api/requests`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        credentials: "include",
        cache: "no-store",
        body: JSON.stringify({
          employeeId: requestDialog.employee.id,
          type: requestDialog.type,
          reason: requestReason.trim(),
          startDate: requestStartDate,
          endDate: requestEndDate,
          ...(requestDialog.type === "permission"
            ? {
                startAt: zonedDateTimeToIso(
                  requestStartDate,
                  requestStartTime,
                  getSystemTimeZone(),
                ),
                endAt: zonedDateTimeToIso(
                  requestEndDate,
                  requestEndTime,
                  getSystemTimeZone(),
                ),
                timezone: getSystemTimeZone(),
              }
            : {}),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(
          typeof data.error === "string" ? data.error : `تعذر تسجيل ${label}.`,
        );
      setRequestDialog(null);
      setRequestReason("");
      await load(false);
      toast.success(`تم تسجيل ${label} بنجاح`);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : `تعذر تسجيل ${label}.`;
      setError(message);
      toast.error(`تعذر تسجيل ${label}`, message);
    } finally {
      setRequestSaving(false);
    }
  };
  const submit = async () => {
    const name = form.name.trim();
    const jobNumber = form.jobNumber.trim();
    const pin = form.pin.trim();
    const phone = form.phone.trim();
    if (!name || !jobNumber) {
      const message = "اسم الموظف والرقم الوظيفي مطلوبان.";
      setError(message);
      toast.warning(message);
      return;
    }
    if (!editingId && pin.length < 4) {
      const message = "رمز PIN يجب أن يتكون من 4 أحرف/أرقام على الأقل.";
      setError(message);
      toast.warning(message);
      return;
    }
    if (!isValidClockTime(form.workStartTime) || !isValidClockTime(form.workEndTime)) {
      const message = "أدخل وقت بداية ونهاية صحيحين لكل موظف بصيغة 24 ساعة (HH:MM).";
      setError(message);
      toast.warning(message);
      return;
    }
    if (form.scheduleType === "ROTATION") {
      const parsedRotationDate = /^\d{4}-\d{2}-\d{2}$/.test(form.rotationStartDate)
        ? new Date(form.rotationStartDate + "T00:00:00.000Z")
        : null;
      if (!parsedRotationDate || !Number.isFinite(parsedRotationDate.getTime()) ||
          parsedRotationDate.toISOString().slice(0, 10) !== form.rotationStartDate) {
        const message = "حدد تاريخ بداية صحيحاً للمناوبة قبل الحفظ.";
        setError(message);
        toast.warning(message);
        return;
      }
    }
    if (form.scheduleType === "ADMIN" && !form.workDays.length) {
      const message = "اختر يوم دوام واحدًا على الأقل.";
      setError(message);
      toast.warning(message);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const grace =
        form.grace.trim() === "" ? 0 : Math.max(0, Number(form.grace) || 0);
      const earlyCheckoutGrace =
        form.earlyCheckoutGrace.trim() === ""
          ? 0
          : Math.min(180, Math.max(0, Number(form.earlyCheckoutGrace) || 0));
      const specialties = form.specialties
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
      const payload: Record<string, unknown> = {
        name,
        jobNumber,
        phone,
        status: form.status,
        scheduleType: form.scheduleType,
        workStartTime: form.workStartTime || null,
        workEndTime: form.workEndTime || null,
        gracePeriodMinutes: grace,
        workDays: form.workDays,
        rotationDaysOn: Math.max(1, Number(form.rotationDaysOn) || 7),
        rotationDaysOff: normalizeRotationDaysOff(form.rotationDaysOff),
        rotationStartDate: form.rotationStartDate || null,
        rotationDailyAttendanceEnabled:
          form.scheduleType === "ROTATION" &&
          form.rotationDailyAttendanceEnabled,
        rotationDailyAttendanceTime:
          form.scheduleType === "ROTATION" &&
          form.rotationDailyAttendanceEnabled
            ? form.rotationDailyAttendanceTime
            : null,
        rotationDailyAttendanceGraceMinutes:
          form.scheduleType === "ROTATION" &&
          form.rotationDailyAttendanceEnabled
            ? Math.min(
                180,
                Math.max(
                  0,
                  Number(form.rotationDailyAttendanceGraceMinutes) || 0,
                ),
              )
            : 0,
        earlyCheckoutGraceMinutes: earlyCheckoutGrace,
        jobRole: form.jobRole.trim() || null,
        locationId: form.locationId || null,
        organizationId: form.organizationId || null,
        branchId: form.branchId || null,
        departmentId: form.departmentId || null,
        specialties,
      };
      if (pin) payload.pin = pin;
      let savedEmployeeId = editingId;
      let savedEmployee: Employee | null = null;
      if (backendEnabled) {
        if (editingId) {
          const result = await updateBackendEmployee(editingId, payload);
          savedEmployeeId = result.employee?.id || editingId;
          savedEmployee = result.employee || null;
        } else {
          const created = await createBackendEmployee({
            ...payload,
            pin,
            avatar: null,
          });
          savedEmployeeId = created.employee?.id || null;
          savedEmployee = created.employee || null;
        }
      } else if (editingId) {
        const current = employees.find((e) => e.id === editingId);
        if (!current) throw new Error("الموظف غير موجود.");
        await saveEmployees(
          employees.map((e) =>
            e.id === editingId
              ? ({
                  ...current,
                  ...payload,
                  gracePeriodMinutes: grace,
                  earlyCheckoutGraceMinutes: earlyCheckoutGrace,
                  jobRole: form.jobRole.trim() || null,
                  ...(pin ? { pinHash: hash(pin) } : {}),
                } as Employee)
              : e,
          ),
        );
      } else {
        const employee: Employee = {
          id: generateId(),
          name,
          jobNumber,
          phone,
          pinHash: hash(pin),
          status: form.status,
          deviceId: null,
          deviceLabel: null,
          createdAt: new Date().toISOString(),
          role: "staff",
          scheduleType: form.scheduleType,
          workStartTime: form.workStartTime,
          workEndTime: form.workEndTime,
          gracePeriodMinutes: grace,
          earlyCheckoutGraceMinutes: earlyCheckoutGrace,
          jobRole: form.jobRole.trim() || null,
          workDays: form.workDays,
          rotationDaysOn: form.rotationDaysOn,
          rotationDaysOff: form.rotationDaysOff,
          rotationStartDate: form.rotationStartDate || null,
          rotationDailyAttendanceEnabled: form.rotationDailyAttendanceEnabled,
          rotationDailyAttendanceTime: form.rotationDailyAttendanceEnabled
            ? form.rotationDailyAttendanceTime
            : null,
          rotationDailyAttendanceGraceMinutes:
            Number(form.rotationDailyAttendanceGraceMinutes) || 0,
          locationId: form.locationId || null,
          organizationId: form.organizationId || null,
          branchId: form.branchId || null,
          departmentId: form.departmentId || null,
          specialties,
          avatar: null,
        };
        await saveEmployees([employee, ...employees]);
      }
      if (savedEmployee)
        setEmployees((prev) =>
          editingId
            ? prev.map((item) =>
                item.id === savedEmployee!.id ? savedEmployee! : item,
              )
            : [
                savedEmployee!,
                ...prev.filter((item) => item.id !== savedEmployee!.id),
              ],
        );
      setForm(emptyForm);
      setEditingId(null);
      setShowForm(false);
      void load(false);
      toast.success(
        editingId ? "تم تحديث الموظف بنجاح" : "تم إضافة الموظف بنجاح",
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذر حفظ الموظف.";
      setError(message);
      toast.error(
        editingId ? "تعذر تحديث الموظف" : "تعذر إضافة الموظف",
        message,
      );
    } finally {
      setSaving(false);
    }
  };
  const edit = (e: Employee) => {
    setEditingId(e.id);
    setForm(formFrom(e));
    setShowForm(true);
    setError(null);
  };
  const remove = async (e: Employee) => {
    if (!confirm(`أرشفة الموظف «${e.name}»؟ سيبقى سجله محفوظًا في دليل الموظفين والتقارير.`)) return;
    setError(null);
    try {
      if (backendEnabled) {
        // The API archives the employee and retains the identity and history.
        // Reload the authoritative directory so the archived employee remains visible.
        await deleteBackendEmployee(e.id);
        await load(false);
      } else {
        // Keep a local directory tombstone instead of erasing the employee identity.
        const nextEmployees = employees.map((item) =>
          item.id === e.id ? { ...item, status: "inactive" as const } : item,
        );
        await saveEmployees(nextEmployees);
        setEmployees(nextEmployees);
      }
      toast.success("تمت أرشفة الموظف؛ بقي سجله محفوظاً في دليل الموظفين");
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذر حذف الموظف.";
      setError(message);
      toast.error("تعذر حذف الموظف", message);
    }
  };
  const restoreEmployee = async (e: Employee) => {
    if (!confirm(`إعادة الموظف «${e.name}» إلى العمل؟ سيُسجّل النظام حدث إعادة تعيين/مباشرة جديداً مع الاحتفاظ بكامل سجله السابق.`)) return;
    setError(null);
    try {
      if (backendEnabled) {
        await updateBackendEmployee(e.id, {
          status: "active",
          lifecycleReason: "إعادة الموظف إلى العمل بعد عودته",
        });
        await load(false);
      } else {
        const nextEmployees = employees.map((item) =>
          item.id === e.id ? { ...item, status: "active" as const } : item,
        );
        await saveEmployees(nextEmployees);
        setEmployees(nextEmployees);
      }
      toast.success("تمت إعادة الموظف إلى العمل مع الاحتفاظ بسجله السابق");
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذرت إعادة الموظف إلى العمل.";
      setError(message);
      toast.error("تعذرت إعادة الموظف إلى العمل", message);
    }
  };
  const resetDevice = async (e: Employee) => {
    if (!confirm(`إلغاء ربط جهاز «${e.name}»؟`)) return;
    try {
      if (backendEnabled) await resetBackendEmployeeDevice(e.id);
      else
        await saveEmployees(
          employees.map((x) =>
            x.id === e.id ? { ...x, deviceId: null, deviceLabel: null } : x,
          ),
        );
      await load(false);
      toast.success("تم إلغاء ربط جهاز الموظف");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "تعذر إلغاء ربط الجهاز.";
      setError(message);
      toast.error("تعذر إلغاء ربط الجهاز", message);
    }
  };
  const directCheckout = async (e: Employee) => {
    if (e.status !== "active" || !isOwner) return;
    if (!confirm(`تسجيل انصراف مباشر للموظف «${e.name}»؟`)) return;
    try {
      const token = localStorage.getItem("hadir.api.token.admin") || "";
      const api = getBackendApiUrl();
      const res = await fetch(`${api}/api/workforce/live`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ employeeId: e.id, type: "check-out" }),
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : "تعذر تسجيل الانصراف المباشر.",
        );
      await load(false);
      toast.success("تم تسجيل الانصراف المباشر");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "تعذر تسجيل الانصراف المباشر.";
      setError(message);
      toast.error("تعذر تسجيل الانصراف المباشر", message);
    }
  };
  const updateWorkforce = async (
    e: Employee,
    patch: {
      isVip?: boolean;
      autoCheckIn?: boolean;
      autoCheckOut?: boolean;
    },
  ) => {
    if (!isOwner) return;
    try {
      const token = localStorage.getItem("hadir.api.token.admin") || "";
      const api = getBackendApiUrl();
      const res = await fetch(`${api}/api/workforce/live`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ employeeId: e.id, ...patch }),
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : "تعذر حفظ إعدادات Workforce.",
        );
      await load(false);
      toast.success("تم حفظ إعدادات Workforce");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "تعذر حفظ إعدادات Workforce.";
      setError(message);
      toast.error("تعذر حفظ إعدادات Workforce", message);
      await load(false);
    }
  };
  const direct = async (e: Employee) => {
    if (e.status !== "active" || !isOwner) return;
    if (!confirm(`تسجيل حضور مباشر للموظف «${e.name}» كمأمورية/مهمة؟`)) return;
    try {
      const token = localStorage.getItem("hadir.api.token.admin") || "";
      const api = getBackendApiUrl();
      const res = await fetch(`${api}/api/manager/attendance`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ employeeId: e.id, type: "check-in" }),
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : "تعذر تسجيل الحضور المباشر.",
        );
      await load(false);
      toast.success("تم تسجيل الحضور المباشر");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "تعذر تسجيل الحضور المباشر.";
      setError(message);
      toast.error("تعذر تسجيل الحضور المباشر", message);
    }
  };
  const archivedEmployees = useMemo(
    () => employees.filter((employee) => employee.status === "inactive"),
    [employees],
  );
  const currentEmployees = useMemo(
    () => employees.filter((employee) => employee.status !== "inactive"),
    [employees],
  );
  const locationsById = useMemo(
    () => new Map(locations.map((location) => [String(location.id), location])),
    [locations],
  );
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return currentEmployees.filter(
      (e) =>
        (!q ||
          `${e.name} ${e.jobNumber} ${e.deviceLabel || ""}`
            .toLowerCase()
            .includes(q)) &&
        (statusFilter === "all" || e.status === statusFilter) &&
        (scheduleFilter === "all" || e.scheduleType === scheduleFilter),
    );
  }, [currentEmployees, deferredQuery, statusFilter, scheduleFilter]);
  useEffect(() => {
    setVisibleEmployeeCount(18);
  }, [query, statusFilter, scheduleFilter, currentEmployees]);
  useEffect(() => {
    setVisibleArchivedCount(12);
  }, [archivedEmployees]);
  const visibleEmployees = useMemo(
    () => filtered.slice(0, visibleEmployeeCount),
    [filtered, visibleEmployeeCount],
  );
  const visibleArchivedEmployees = useMemo(
    () => archivedEmployees.slice(0, visibleArchivedCount),
    [archivedEmployees, visibleArchivedCount],
  );
  const escapedIds = useMemo(
    () =>
      new Set(
        currentEmployees
          .filter((employee) => escapeStatusFor(employee.id) === "escaped")
          .map((employee) => employee.id),
      ),
    [currentEmployees, escapeStatusFor],
  );
  const configurationHealth = useMemo(
    () => summarizeEmployeeConfigurationHealth(employees, locations.length),
    [employees, locations.length],
  );
  const stats = {
    total: currentEmployees.length,
    active: currentEmployees.filter(
      (e) => e.status === "active" && !escapedIds.has(e.id),
    ).length,
    suspended: currentEmployees.filter((e) => e.status === "suspended").length,
    devices: currentEmployees.filter((e) => !!e.deviceId).length,
    vip: currentEmployees.filter(
      (e) => e.status === "active" && !escapedIds.has(e.id) && e.isVip,
    ).length,
    escaped: escapedIds.size,
  };
  return (
    <ManagerLayout
      title="الموظفون"
      subtitle="دليل الموظفين الموحد — البيانات من النظام مباشرة."
    >
      <div className="space-y-5">
        <section className="hud-card overflow-hidden border-primary/25 bg-primary/[0.025] p-5 sm:p-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="mono text-xs font-bold text-primary">
                EMPLOYEE DIRECTORY
              </div>
              <h1 className="mt-1 text-2xl font-black">إدارة الموظفين</h1>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowImport((v) => !v)}
              >
                {showImport ? "إغلاق الاستيراد" : "استيراد / تصدير"}
              </button>
              {canAdd && (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    setEditingId(null);
                    setForm(emptyForm);
                    setError(null);
                    setShowForm((v) => !v);
                  }}
                >
                  {showForm ? "إغلاق النموذج" : "+ إضافة موظف"}
                </button>
              )}
            </div>
          </div>
        </section>
        {configurationHealth.hasWarnings && (
          <section
            role="status"
            aria-live="polite"
            className="hud-card border-border/70 bg-card/70 p-4"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div className="min-w-0 space-y-2">
                <h2 className="font-bold">إعدادات حضور تحتاج مراجعة</h2>
                {configurationHealth.unassignedLocationCount > 0 && (
                  <p className="text-sm text-muted-foreground">
                    يوجد {configurationHealth.unassignedLocationCount} موظفاً نشطاً
                    بلا موقع محدد.{" "}
                    {configurationHealth.locationCount === 0
                      ? "لا توجد مواقع مهيأة يمكن التحقق منها."
                      : configurationHealth.locationAssignmentRisk
                        ? `ومع وجود ${configurationHealth.locationCount} مواقع، يستخدم التحقق الجغرافي المقر الرئيسي افتراضياً عند غياب التعيين؛ راجع التوزيع قبل اعتماد المواقع المتعددة.`
                        : "النظام يستخدم الموقع الافتراضي الوحيد عند غياب التعيين؛ تأكد من صحة ذلك."}
                  </p>
                )}
                {configurationHealth.incompleteRotationScheduleCount > 0 && (
                  <p className="text-sm text-muted-foreground">
                    توجد {configurationHealth.incompleteRotationScheduleCount} مناوبات
                    نشطة بلا وقت بداية أو نهاية صالح أو تاريخ بداية صحيح؛ لن يستطيع محرك
                    الدوام احتسابها بصورة موثوقة قبل استكمال بياناتها.
                  </p>
                )}
                <p className="text-xs font-semibold text-amber-700">
                  هذه تنبيهات قراءة فقط؛ لم يتم تغيير مواقع الموظفين أو جداولهم تلقائياً.
                </p>
              </div>
            </div>
          </section>
        )}
        {showImport && (
          <section className="hud-card p-5">
            <div className="mb-4">
              <div className="mono text-xs font-bold text-primary">
                SMART IMPORT
              </div>
              <h2 className="mt-1 font-bold">استيراد وتصدير الموظفين</h2>
            </div>
            <Suspense
              fallback={
                <div className="py-4 text-sm text-muted-foreground" role="status">
                  جارٍ تحميل أدوات الاستيراد…
                </div>
              }
            >
              <SmartEmployeeImport onImported={() => void load(false)} />
            </Suspense>
          </section>
        )}
        {showForm && (
          <section
            className={
              editingId
                ? "fixed top-0 bottom-0 right-0 z-[70] w-full max-w-2xl manager-employee-editor overflow-y-auto rounded-none border-l border-border/80 bg-card p-5 shadow-2xl sm:p-6"
                : "hud-card p-5 sm:p-6"
            }
          >
            <div className="sticky top-0 z-10 -mx-5 -mt-5 mb-5 flex items-start justify-between gap-3 border-b border-border/70 bg-card/95 px-5 py-4 backdrop-blur sm:-mx-6 sm:px-6">
              <div>
                <div className="mono text-xs font-bold text-primary">
                  EMPLOYEE FORM
                </div>
                <h2 className="mt-1 text-lg font-black">
                  {editingId ? "تعديل بيانات الموظف" : "إضافة موظف جديد"}
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  الأدوار الإدارية تُدار من الإعدادات، وليس من هذه الصفحة.
                </p>
              </div>
              {editingId && (
                <button
                  type="button"
                  className="btn-secondary text-xs"
                  onClick={() => {
                    setEditingId(null);
                    setForm(emptyForm);
                    setShowForm(false);
                  }}
                >
                  إلغاء
                </button>
              )}
            </div>
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
              <Field label="اسم الموظف">
                <input
                  className="input w-full"
                  placeholder="اكتب الاسم"
                  value={form.name}
                  onChange={(e) => setField("name", e.target.value)}
                />
              </Field>
              <Field label="رقم الهاتف" hint="اختياري — يظهر في جدول المناوبين">
                <input
                  className="input mono w-full"
                  type="tel"
                  inputMode="tel"
                  placeholder="مثال: 09xxxxxxxx"
                  value={form.phone}
                  onChange={(e) => setField("phone", e.target.value)}
                />
              </Field>
              <Field label="الرقم الوظيفي">
                <input
                  className="input mono w-full"
                  inputMode="text"
                  autoComplete="off"
                  placeholder="مثال: D718075"
                  value={form.jobNumber}
                  onChange={(e) => setField("jobNumber", e.target.value)}
                />
              </Field>
              <Field
                label="الرتبة - الدور"
                hint="اختياري — يظهر بجانب الموظف في جدول المناوبين اليومي."
              >
                <input
                  className="input w-full"
                  placeholder="مثال: رقيب — مسؤول المناوبة"
                  value={form.jobRole}
                  onChange={(e) => setField("jobRole", e.target.value)}
                  maxLength={160}
                />
              </Field>
              <Field
                label="رمز PIN"
                hint={
                  editingId
                    ? "اتركه فارغًا للإبقاء على الحالي."
                    : "4 أحرف/أرقام على الأقل."
                }
              >
                <input
                  className="input mono w-full"
                  type="password"
                  placeholder={editingId ? "اختياري" : "أدخل PIN"}
                  value={form.pin}
                  onChange={(e) => setField("pin", e.target.value)}
                />
              </Field>
              <Field label="الحالة">
                <select
                  className="input w-full"
                  value={form.status}
                  onChange={(e) =>
                    setField("status", e.target.value as FormState["status"])
                  }
                >
                  <option value="active">فعال</option>
                  <option value="suspended">موقوف</option>
                  <option value="inactive">مؤرشف / منتهي الخدمة</option>
                </select>
              </Field>
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-3">
              <Field label="نوع الدوام">
                <select
                  className="input w-full"
                  value={form.scheduleType}
                  onChange={(e) =>
                    setField("scheduleType", e.target.value as ScheduleType)
                  }
                >
                  <option value="ADMIN">إداري</option>
                  <option value="ROTATION">تناوبي</option>
                </select>
              </Field>
              <Field label="بداية الدوام" hint="مطلوب ويُحدد بشكل مستقل لكل موظف.">
                <input
                  className="input w-full"
                  type="time"
                  required
                  value={form.workStartTime}
                  onChange={(e) => setField("workStartTime", e.target.value)}
                />
              </Field>
              <Field label="نهاية الدوام" hint="مطلوب ويُحدد بشكل مستقل لكل موظف.">
                <input
                  className="input w-full"
                  type="time"
                  required
                  value={form.workEndTime}
                  onChange={(e) => setField("workEndTime", e.target.value)}
                />
              </Field>
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-3">
              <Field
                label="فترة السماح بالتأخير"
                hint="يبدأ الحقل فارغًا؛ اكتب 6 مباشرة وليس 06."
              >
                <input
                  className="input mono w-full"
                  type="number"
                  min="0"
                  inputMode="numeric"
                  placeholder="مثال: 6"
                  value={form.grace}
                  onChange={(e) => setField("grace", e.target.value)}
                />
              </Field>
              <Field
                label="فترة السماح بالانصراف المبكر"
                hint="مثال: 60 = يسمح بالانصراف قبل نهاية الدوام بـ60 دقيقة دون طلب استئذان."
              >
                <input
                  className="input mono w-full"
                  type="number"
                  min="0"
                  max="1440"
                  inputMode="numeric"
                  placeholder="مثال: 60"
                  value={form.earlyCheckoutGrace}
                  onChange={(e) =>
                    setField("earlyCheckoutGrace", e.target.value)
                  }
                />
              </Field>
              <Field label="موقع العمل">
                <select
                  className="input w-full"
                  value={form.locationId}
                  onChange={(e) => setField("locationId", e.target.value)}
                >
                  <option value="">المقر الرئيسي</option>
                  {locations
                    .filter(
                      (l) => String(l.name || "").trim() !== "المقر الرئيسي",
                    )
                    .map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                </select>
              </Field>
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-3">
              <Field label="المؤسسة">
                <select className="input w-full" value={form.organizationId} onChange={(e) => setForm((p) => ({ ...p, organizationId: e.target.value, branchId: "", departmentId: "" }))}>
                  <option value="">اختر المؤسسة</option>
                  {orgRefs.organizations.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </Field>
              <Field label="الفرع">
                <select className="input w-full" value={form.branchId} onChange={(e) => setForm((p) => ({ ...p, branchId: e.target.value, departmentId: "" }))}>
                  <option value="">كل الفروع / غير محدد</option>
                  {orgRefs.branches.filter((x) => !form.organizationId || x.organizationId === form.organizationId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </Field>
              <Field label="القسم">
                <select className="input w-full" value={form.departmentId} onChange={(e) => setField("departmentId", e.target.value)}>
                  <option value="">كل الأقسام / غير محدد</option>
                  {orgRefs.departments.filter((x) => (!form.organizationId || x.organizationId === form.organizationId) && (!form.branchId || x.branchId === form.branchId)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </Field>
            </div>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <Field
                label="نوع العمل"
                hint="تؤخذ من تخصصات الشركة التي يضيفها المالك"
              >
                <CompanySpecialtySelect
                  value={form.specialties}
                  onChange={(v) =>
                    setForm((prev) => ({ ...prev, specialties: v }))
                  }
                />
              </Field>
              <div className="rounded-xl border border-primary/15 bg-primary/[0.04] p-3 text-[11px] leading-5 text-muted-foreground">
                <span className="font-bold text-foreground">
                  قاعدة الانصراف:
                </span>{" "}
                إذا كانت القيمة 60 دقيقة ونهاية الدوام 16:00، يستطيع الموظف
                تسجيل الانصراف من 15:00. قبل ذلك يحتاج إلى موافقة الإدارة على
                طلب انصراف مبكر.
              </div>
            </div>
            {form.scheduleType === "ADMIN" && (
              <div className="mt-4">
                <div className="mb-2 text-xs font-bold">أيام الدوام</div>
                <div className="flex flex-wrap gap-2">
                  {days.map((d, i) => (
                    <button
                      key={d}
                      type="button"
                      className={
                        form.workDays.includes(i)
                          ? "btn-primary text-xs"
                          : "btn-secondary text-xs"
                      }
                      onClick={() => toggleDay(i)}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {form.scheduleType === "ROTATION" && (
              <div className="mt-4 space-y-4 rounded-2xl border border-border/60 bg-background/20 p-4">
                <div className="grid gap-4 md:grid-cols-3">
                  <Field label="أيام العمل">
                    <select
                      className="input w-full"
                      value={form.rotationDaysOn}
                      onChange={(e) =>
                        setField("rotationDaysOn", Number(e.target.value))
                      }
                    >
                      {rotationDays.map((d) => (
                        <option key={d} value={d}>
                          {d} يوم
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="أيام الراحة">
                    <select
                      className="input w-full"
                      value={form.rotationDaysOff}
                      onChange={(e) =>
                        setField("rotationDaysOff", Number(e.target.value))
                      }
                    >
                      <option value={0}>بدون راحة</option>
                      {rotationDays.map((d) => (
                        <option key={d} value={d}>
                          {d} يوم
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="تاريخ أول مناوبة">
                    <input
                      className="input w-full"
                      type="date"
                      value={form.rotationStartDate}
                      onChange={(e) =>
                        setField("rotationStartDate", e.target.value)
                      }
                    />
                  </Field>
                </div>
                <div className="rounded-xl border border-primary/20 bg-primary/[0.04] p-3">
                  <label className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4"
                      checked={form.rotationDailyAttendanceEnabled}
                      onChange={(e) =>
                        setField(
                          "rotationDailyAttendanceEnabled",
                          e.target.checked,
                        )
                      }
                    />
                    <span>
                      <span className="block text-sm font-bold">
                        تسجيل حضور يومي أثناء المناوبة
                      </span>
                      <span className="mt-1 block text-[11px] leading-5 text-muted-foreground">
                        عند التفعيل يجب على الموظف تسجيل حضوره مرة واحدة كل يوم
                        عمل تناوبي. إذا سجل بعد المهلة يظهر متأخرًا، وإذا لم
                        يسجل إطلاقًا يظهر غائبًا لذلك اليوم فقط، ويعود للحضور
                        عند تسجيله في اليوم التالي. يبقى الانصراف عند نهاية كتلة
                        المناوبة.
                      </span>
                    </span>
                  </label>
                  {form.rotationDailyAttendanceEnabled && (
                    <div className="mt-3 grid gap-4 md:grid-cols-2">
                      <Field
                        label="وقت التسجيل اليومي"
                        hint="مثال: 12:00 — لا يسمح بالتسجيل قبل هذا الوقت."
                      >
                        <input
                          className="input mono w-full"
                          type="time"
                          value={form.rotationDailyAttendanceTime}
                          onChange={(e) =>
                            setField(
                              "rotationDailyAttendanceTime",
                              e.target.value,
                            )
                          }
                        />
                      </Field>
                      <Field
                        label="مهلة التسجيل بعد الوقت"
                        hint="مثال: 15 = يسمح بالتسجيل من 12:00 حتى 12:15 فقط."
                      >
                        <input
                          className="input mono w-full"
                          type="number"
                          min="0"
                          max="180"
                          inputMode="numeric"
                          placeholder="مثال: 15"
                          value={form.rotationDailyAttendanceGraceMinutes}
                          onChange={(e) =>
                            setField(
                              "rotationDailyAttendanceGraceMinutes",
                              e.target.value,
                            )
                          }
                        />
                      </Field>
                    </div>
                  )}
                </div>
              </div>
            )}
            <div className="sticky bottom-0 z-10 mt-5 -mx-5 flex justify-end border-t border-border/70 bg-card/95 px-5 py-4 backdrop-blur sm:-mx-6">
              <button
                type="button"
                className="btn-primary min-w-36"
                disabled={saving}
                onClick={() => void submit()}
              >
                {saving
                  ? "جاري الحفظ…"
                  : editingId
                    ? "حفظ التعديل"
                    : "إضافة الموظف"}
              </button>
            </div>
            {error && (
              <div className="mt-3 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                {error}
              </div>
            )}
          </section>
        )}
        <section className="hud-card overflow-hidden border-border/70 bg-card/70 p-5 sm:p-6">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
            <div className="rounded-2xl border border-border/70 bg-secondary/40 p-4 text-right shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-sky-700 dark:text-sky-300">
                  الإجمالي
                </span>
                <span
                  className="live-status-dot bg-sky-400"
                  data-status="info"
                  aria-hidden="true"
                />
              </div>
              <div className="mono mt-2 text-2xl font-black text-foreground dark:text-white">
                {stats.total}
              </div>
            </div>
            <div className="rounded-2xl border border-border/70 bg-secondary/40 p-4 text-right shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
                  فعال
                </span>
                <span
                  className="live-status-dot bg-emerald-400"
                  data-status="online"
                  aria-hidden="true"
                />
              </div>
              <div className="mono mt-2 text-2xl font-black text-foreground dark:text-white">
                {stats.active}
              </div>
            </div>
            <div className="rounded-2xl border border-border/70 bg-secondary/40 p-4 text-right shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-rose-700 dark:text-rose-300">
                  موقوف
                </span>
                <span
                  className="live-status-dot bg-rose-400"
                  data-status="danger"
                  aria-hidden="true"
                />
              </div>
              <div className="mono mt-2 text-2xl font-black text-foreground dark:text-white">
                {stats.suspended}
              </div>
            </div>
            <div className="rounded-2xl border border-border/70 bg-secondary/40 p-4 text-right shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-violet-700 dark:text-violet-300">
                  أجهزة موثقة
                </span>
                <span
                  className="live-status-dot bg-violet-400"
                  data-status="info"
                  aria-hidden="true"
                />
              </div>
              <div className="mono mt-2 text-2xl font-black text-foreground dark:text-white">
                {stats.devices}
              </div>
            </div>
            <div className="rounded-2xl border border-border/70 bg-secondary/40 p-4 text-right shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-amber-700 dark:text-amber-300">
                  VIP مفعل
                </span>
                <span
                  className="live-status-dot bg-amber-400"
                  data-status="vip"
                  aria-hidden="true"
                />
              </div>
              <div className="mono mt-2 text-2xl font-black text-foreground dark:text-white">
                {stats.vip}
              </div>
            </div>
            <div className="rounded-2xl border border-border/70 bg-secondary/40 p-4 text-right shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-red-700 dark:text-red-300">
                  هارب الآن
                </span>
                <span
                  className="live-status-dot bg-red-400"
                  data-status="danger"
                  aria-hidden="true"
                />
              </div>
              <div className="mono mt-2 text-2xl font-black text-foreground dark:text-white">
                {stats.escaped}
              </div>
            </div>
          </div>
        </section>
        <section className="hud-card overflow-hidden p-5 sm:p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <div className="mono text-xs font-bold text-primary">
                LIVE DIRECTORY
              </div>
              <h2 className="mt-1 text-lg font-black">
                قائمة الموظفين{" "}
                <span className="font-normal text-muted-foreground">
                  ({filtered.length})
                </span>
              </h2>
            </div>
            <div className="grid w-full gap-2 sm:grid-cols-[1fr_auto_auto] lg:w-auto">
              <input
                className="input lg:w-72"
                placeholder="بحث بالاسم أو الرقم أو الجهاز"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <select
                className="input"
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as typeof statusFilter)
                }
              >
                <option value="all">كل الحالات</option>
                <option value="active">فعال</option>
                <option value="suspended">موقوف</option>
              </select>
              <select
                className="input"
                value={scheduleFilter}
                onChange={(e) =>
                  setScheduleFilter(e.target.value as typeof scheduleFilter)
                }
              >
                <option value="all">كل أنواع الدوام</option>
                <option value="ADMIN">إداري</option>
                <option value="ROTATION">تناوبي</option>
              </select>
            </div>
          </div>
          {loading ? (
            <div className="py-16 text-center text-sm text-muted-foreground">
              جاري مزامنة الموظفين من قاعدة بيانات النظام…
            </div>
          ) : error && !showForm ? (
            <div className="mt-5 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
              {error}
              <button
                type="button"
                className="mr-3 underline"
                onClick={() => void load(true)}
              >
                إعادة المحاولة
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="mt-5 rounded-2xl border border-dashed border-border/70 py-16 text-center">
              <div className="text-3xl">⌕</div>
              <p className="mt-2 text-sm font-bold">لا توجد نتائج</p>
              <p className="mt-1 text-xs text-muted-foreground">
                جرّب تغيير البحث أو الفلاتر.
              </p>
            </div>
          ) : (
            <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {visibleEmployees.map((e) => (
                <EmployeeCard
                  key={e.id}
                  e={e}
                  location={
                    locationsById.get(String(e.locationId)) ||
                    locationsById.get("main")
                  }
                  canManage={canManage}
                  isOwner={isOwner}
                  onCheckout={directCheckout}
                  onWorkforceUpdate={updateWorkforce}
                  escapeStatus={escapeStatusFor(e.id)}
                  onEdit={edit}
                  onRemove={remove}
                  onRestore={restoreEmployee}
                  onReset={resetDevice}
                  onDirect={direct}
                  onEscape={(x) => void changeEscape(x, "escaped")}
                  onReturn={(x) => void changeEscape(x, "returned")}
                  onRequest={openAdminEmployeeRequest}
                />
              ))}
            </div>
          )}
          {!loading && !error && filtered.length > visibleEmployees.length && (
            <div className="mt-5 flex justify-center">
              <button
                type="button"
                className="btn-secondary min-h-11 px-6"
                onClick={() =>
                  setVisibleEmployeeCount((count) =>
                    Math.min(count + 18, filtered.length),
                  )
                }
              >
                تحميل 18 موظفاً إضافياً
                <span className="mr-2 text-xs text-muted-foreground">
                  ({visibleEmployees.length} من {filtered.length})
                </span>
              </button>
            </div>
          )}
        </section>

        <section className="hud-card overflow-hidden border-border/70 bg-card/60 p-4 sm:p-5">
          <button
            type="button"
            className="flex w-full items-center justify-between gap-3 text-right"
            aria-expanded={archivedOpen}
            aria-controls="archived-employees-panel"
            onClick={() => setArchivedOpen((open) => !open)}
          >
            <span className="min-w-0">
              <span className="block text-sm font-black">
                الموظفون المؤرشفون
                <span className="mr-2 font-normal text-muted-foreground">
                  ({archivedEmployees.length})
                </span>
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">
                قائمة منفصلة مطوية؛ تبقى السجلات محفوظة ويمكن إعادة الموظف للعمل.
              </span>
            </span>
            <span
              aria-hidden="true"
              className={`shrink-0 text-lg transition-transform ${archivedOpen ? "rotate-180" : ""}`}
            >
              ⌄
            </span>
          </button>
          {archivedOpen && (
            <div id="archived-employees-panel" className="mt-4 border-t border-border/60 pt-4">
              {archivedEmployees.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  لا يوجد موظفون مؤرشفون.
                </p>
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                    {visibleArchivedEmployees.map((e) => (
                      <EmployeeCard
                        key={e.id}
                        e={e}
                        location={
                          locationsById.get(String(e.locationId)) ||
                          locationsById.get("main")
                        }
                        canManage={canManage}
                        isOwner={isOwner}
                        onCheckout={directCheckout}
                        onWorkforceUpdate={updateWorkforce}
                        escapeStatus={escapeStatusFor(e.id)}
                        onEdit={edit}
                        onRemove={remove}
                        onRestore={restoreEmployee}
                        onReset={resetDevice}
                        onDirect={direct}
                        onEscape={(x) => void changeEscape(x, "escaped")}
                        onReturn={(x) => void changeEscape(x, "returned")}
                        onRequest={openAdminEmployeeRequest}
                      />
                    ))}
                  </div>
                  {archivedEmployees.length > visibleArchivedEmployees.length && (
                    <div className="mt-4 flex justify-center">
                      <button
                        type="button"
                        className="btn-secondary min-h-11 px-6"
                        onClick={() =>
                          setVisibleArchivedCount((count) =>
                            Math.min(count + 12, archivedEmployees.length),
                          )
                        }
                      >
                        تحميل المزيد من المؤرشفين
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </section>

        {requestDialog && (
          <div
            className="fixed inset-0 z-[90] grid place-items-center bg-black/45 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="request-dialog-title"
          >
            <div className="w-full max-w-md rounded-2xl border border-border/80 bg-card p-5 shadow-2xl">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="mono text-xs font-bold text-primary">
                    REQUEST · D1
                  </div>
                  <h2
                    id="request-dialog-title"
                    className="mt-1 text-lg font-black"
                  >
                    {requestDialog.type === "permission"
                      ? "تسجيل إذن"
                      : "تسجيل إجازة"}
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {requestDialog.employee.name} ·{" "}
                    {requestDialog.employee.jobNumber}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn-secondary text-xs"
                  onClick={() => setRequestDialog(null)}
                  disabled={requestSaving}
                >
                  إلغاء
                </button>
              </div>
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <Field label="أول يوم">
                  <input
                    className="input w-full"
                    type="date"
                    value={requestStartDate}
                    onChange={(ev) => setRequestStartDate(ev.target.value)}
                  />
                </Field>
                <Field label="آخر يوم">
                  <input
                    className="input w-full"
                    type="date"
                    min={requestStartDate || undefined}
                    value={requestEndDate}
                    onChange={(ev) => setRequestEndDate(ev.target.value)}
                  />
                </Field>
              </div>
              {requestDialog.type === "permission" && (
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <Field label="وقت بداية الإذن">
                    <input
                      className="input w-full"
                      type="time"
                      value={requestStartTime}
                      onChange={(event) => setRequestStartTime(event.target.value)}
                    />
                  </Field>
                  <Field label="وقت نهاية الإذن">
                    <input
                      className="input w-full"
                      type="time"
                      value={requestEndTime}
                      onChange={(event) => setRequestEndTime(event.target.value)}
                    />
                  </Field>
                  <p className="sm:col-span-2 text-[11px] text-muted-foreground">
                    سيُحتسب الإذن وفق توقيت المؤسسة، ولن يلغي تقييم بقية المناوبة.
                  </p>
                </div>
              )}
              <div className="mt-4">
                <Field label="السبب / الملاحظة">
                  <textarea
                    className="input min-h-24 w-full resize-y"
                    value={requestReason}
                    onChange={(ev) => setRequestReason(ev.target.value)}
                    placeholder={
                      requestDialog.type === "permission"
                        ? "سبب الإذن"
                        : "سبب الإجازة"
                    }
                  />
                </Field>
              </div>
              <div className="mt-4 rounded-xl border border-primary/15 bg-primary/[0.04] p-3 text-[11px] leading-5 text-muted-foreground">
                سيتم حفظ الفترة كاملة في D1. بعد انتهاء آخر يوم يعود تقييم
                الموظف تلقائيًا إلى جدول دوامه الفعلي.
              </div>
              {error && (
                <div className="mt-3 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                  {error}
                </div>
              )}
              <button
                type="button"
                className="btn-primary mt-4 w-full"
                disabled={requestSaving}
                onClick={() => void createAdminEmployeeRequest()}
              >
                {requestSaving ? "جاري الحفظ في D1…" : "حفظ الفترة"}
              </button>
            </div>
          </div>
        )}
      </div>
    </ManagerLayout>
  );
}
