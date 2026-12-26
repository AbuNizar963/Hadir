import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ManagerLayout from "@/components/layout/ManagerLayout";
import { currentManager } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getEmployees, getSettings } from "@/lib/storage";
import {
  getBackendCompanyLogoUrl,
  getBackendDailyRoster,
  getBackendDailyRosterEligibility,
  getBackendDailyRosterApproval,
  submitBackendDailyRosterForApproval,
  approveBackendDailyRoster,
  rejectBackendDailyRoster,
  getBackendEmployees,
  getBackendSettings,
  saveBackendDailyRosterAssignment,
  deleteBackendDailyRosterAssignment,
  saveBackendDailyRosterMonth,
  issueBackendDailyRosterDocument,
  cancelBackendDailyRosterDocument,
  type DailyRosterIssuedDocument,
  type DailyRosterAssignment,
  type BackendDailyRosterApproval,
} from "@/lib/backend";
import { getCalendarDayKey } from "@/lib/schedule";
import {
  downloadDailyRosterPdf,
  openDailyRosterPrintPreview,
  type DailyRosterDocumentContent,
} from "@/lib/dailyRosterDocument";
import { getSystemTimeZone } from "@/lib/systemTimezone";
import {
  AlertCircle,
  CalendarDays,
  Check,
  RefreshCw,
  Settings2,
  Printer,
  Users,
} from "lucide-react";
import type { Employee } from "@/types";
import { canSyncDailyRosterEmployees, isActiveDailyRosterEmployee } from "@/lib/dailyRosterSyncSafety";
import { createSpecialtyOrderIndex, normalizeSpecialtyOrderKey, sortSpecialtiesByConfiguredOrder } from "@/lib/specialtyOrder";
import { setD1View } from "@/lib/d1View";

type ColumnKey = "name" | "jobRole" | "position" | "phone" | "notes";
type TypographySection = "header" | "table" | "text" | "date" | "watermark";
type TypographyStyle = { fontFamily: "Amiri" | "Aref Ruqaa"; fontSize: number; fontWeight: "400" | "700" };
type NumericSettingInputProps = {
  value: number;
  min: number;
  max: number;
  step?: number;
  className?: string;
  onCommit: (value: number) => void;
};

/**
 * Keep the editable value as text while the user is typing. Committing and
 * clamping on every keystroke prevents clearing/replacing a controlled number.
 */
function NumericSettingInput({
  value,
  min,
  max,
  step = 1,
  className,
  onCommit,
}: NumericSettingInputProps) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    if (draft.trim() === "") {
      setDraft(String(value));
      return;
    }
    const parsed = Number(draft);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const next = Math.max(min, Math.min(max, parsed));
    onCommit(next);
    setDraft(String(next));
  };

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      inputMode="decimal"
      className={className}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

const defaultTypography: Record<TypographySection, TypographyStyle> = {
  header: { fontFamily: "Amiri", fontSize: 10, fontWeight: "700" },
  table: { fontFamily: "Amiri", fontSize: 10.5, fontWeight: "400" },
  text: { fontFamily: "Amiri", fontSize: 16, fontWeight: "700" },
  date: { fontFamily: "Amiri", fontSize: 14, fontWeight: "700" },
  watermark: { fontFamily: "Aref Ruqaa", fontSize: 11, fontWeight: "400" },
};
type RosterTemplate = {
  title: string;
  columns: ColumnKey[];
  headerRight: string;
  headerLeft: string;
  recipient: string;
  signerRank: string;
  signerName: string;
  signerRole: string;
  signerUnit: string;
  /** Legacy field retained for older saved roster templates. */
  signerTitle: string;
  dailyPages: boolean;
  watermark: boolean;
  watermarkText: string;
  watermarkOpacity: number;
  watermarkScale: number;
  showLogo: boolean;
  showWatermarkText: boolean;
  visiblePositions: string[];
  savedSpecialties: string[];
  savedEmployeesBySpecialty: Record<string, string[]>;
  sectionTypography: Record<TypographySection, TypographyStyle>;
};

function getCurrentMonthKey(): string {
  const today = new Date();
  const calendarDay = getCalendarDayKey(today, getSystemTimeZone());
  if (calendarDay) return calendarDay.slice(0, 7);

  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
}
const columnLabels: Record<ColumnKey, string> = {
  name: "اسم الموظف",
  jobRole: "الرتبة - الدور",
  position: "الاختصاص",
  phone: "رقم الهاتف",
  notes: "ملاحظات",
};
const defaultTemplate: RosterTemplate = {
  title: "جدول المناوبات اليومية",
  columns: ["name", "jobRole", "position", "phone", "notes"],
  headerRight: "",
  headerLeft: "",
  recipient: "",
  signerRank: "المقدم",
  signerName: "غسان صالح كنو",
  signerRole: "رئيس قسم شرطة",
  signerUnit: "الشهباء",
  signerTitle: "",
  dailyPages: true,
  watermark: true,
  watermarkText: "وزارة الداخلية",
  watermarkOpacity: 12,
  watermarkScale: 100,
  showLogo: true,
  showWatermarkText: true,
  visiblePositions: [],
  savedSpecialties: [],
  savedEmployeesBySpecialty: {},
  sectionTypography: defaultTypography,
};

function normalizeTemplate(value: unknown): RosterTemplate {
  if (!value || typeof value !== "object" || Array.isArray(value)) return defaultTemplate;
  const config = value as Record<string, unknown>;
  const validColumns = Array.isArray(config.columns)
    ? config.columns.filter((column): column is ColumnKey =>
        column === "name" || column === "jobRole" || column === "position" || column === "phone" || column === "notes",
      )
    : defaultTemplate.columns;
  return {
    title: typeof config.title === "string" ? config.title : defaultTemplate.title,
    columns: Array.from(new Set([...validColumns, "name", "jobRole", "phone", "notes"])) as ColumnKey[],
    headerRight: typeof config.headerRight === "string" ? config.headerRight : defaultTemplate.headerRight,
    headerLeft: typeof config.headerLeft === "string" ? config.headerLeft : defaultTemplate.headerLeft,
    recipient: typeof config.recipient === "string" ? config.recipient : defaultTemplate.recipient,
    signerRank: typeof config.signerRank === "string" ? config.signerRank : defaultTemplate.signerRank,
    signerName: typeof config.signerName === "string" ? config.signerName : defaultTemplate.signerName,
    signerRole: typeof config.signerRole === "string"
      ? config.signerRole
      : typeof config.signerTitle === "string" ? config.signerTitle : defaultTemplate.signerRole,
    signerUnit: typeof config.signerUnit === "string" ? config.signerUnit : defaultTemplate.signerUnit,
    signerTitle: typeof config.signerTitle === "string" ? config.signerTitle : defaultTemplate.signerTitle,
    dailyPages: typeof config.dailyPages === "boolean" ? config.dailyPages : defaultTemplate.dailyPages,
    watermark: typeof config.watermark === "boolean" ? config.watermark : defaultTemplate.watermark,
    watermarkText: typeof config.watermarkText === "string" ? config.watermarkText : defaultTemplate.watermarkText,
    watermarkOpacity: typeof config.watermarkOpacity === "number" ? config.watermarkOpacity : defaultTemplate.watermarkOpacity,
    watermarkScale: typeof config.watermarkScale === "number" ? config.watermarkScale : defaultTemplate.watermarkScale,
    showLogo: typeof config.showLogo === "boolean" ? config.showLogo : defaultTemplate.showLogo,
    showWatermarkText: typeof config.showWatermarkText === "boolean" ? config.showWatermarkText : defaultTemplate.showWatermarkText,
    visiblePositions: Array.isArray(config.visiblePositions)
      ? config.visiblePositions.map(String).filter(Boolean)
      : defaultTemplate.visiblePositions,
    savedSpecialties: Array.isArray(config.savedSpecialties)
      ? Array.from(new Set(config.savedSpecialties.map(String).filter(Boolean)))
      : defaultTemplate.savedSpecialties,
    savedEmployeesBySpecialty: config.savedEmployeesBySpecialty && typeof config.savedEmployeesBySpecialty === "object" && !Array.isArray(config.savedEmployeesBySpecialty)
      ? Object.fromEntries(Object.entries(config.savedEmployeesBySpecialty as Record<string, unknown>).map(([key, value]) => [key, Array.isArray(value) ? Array.from(new Set(value.map(String).filter(Boolean))) : []]))
      : defaultTemplate.savedEmployeesBySpecialty,
    sectionTypography: (() => {
      const configured = config.sectionTypography && typeof config.sectionTypography === "object" && !Array.isArray(config.sectionTypography)
        ? config.sectionTypography as Record<string, unknown>
        : {};
      const legacyDate: TypographyStyle = {
        fontFamily: config.dateFontFamily === "Aref Ruqaa" ? "Aref Ruqaa" : "Amiri",
        fontSize: typeof config.dateFontSize === "number" ? Math.max(8, Math.min(24, config.dateFontSize)) : defaultTypography.date.fontSize,
        fontWeight: config.dateFontWeight === "400" ? "400" : "700",
      };
      const normalizeStyle = (value: unknown, fallback: TypographyStyle): TypographyStyle => {
        const style = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
        return {
          fontFamily: style.fontFamily === "Aref Ruqaa" ? "Aref Ruqaa" : style.fontFamily === "Amiri" ? "Amiri" : fallback.fontFamily,
          fontSize: typeof style.fontSize === "number" ? Math.max(8, Math.min(24, style.fontSize)) : fallback.fontSize,
          fontWeight: style.fontWeight === "400" || style.fontWeight === "700" ? style.fontWeight : fallback.fontWeight,
        };
      };
      return {
        header: normalizeStyle(configured.header, defaultTypography.header),
        table: normalizeStyle(configured.table, defaultTypography.table),
        text: normalizeStyle(configured.text, defaultTypography.text),
        date: normalizeStyle(configured.date, legacyDate),
        watermark: normalizeStyle(configured.watermark, defaultTypography.watermark),
      };
    })(),
  };
}

function getBranding(): Record<string, unknown> {
  const settings = getSettings() as unknown as Record<string, unknown>;
  return {
    brandName: String(settings.brandName || settings.companyName || "Hadir"),
    brandLogo: settings.brandLogo || settings.logoUrl || getBackendCompanyLogoUrl(),
    companyName: String(settings.companyName || ""),
    departmentName: String(settings.departmentName || ""),
    timezone: getSystemTimeZone() || "Asia/Damascus",
  };
}

export default function ManagerDailyRoster() {
  const [month, setMonth] = useState(() => getCurrentMonthKey());
  const [selectedSpecialties, setSelectedSpecialties] = useState<string[]>([]);
  const [employees, setEmployees] = useState<Employee[]>(getEmployees());
  const [configuredSpecialties, setConfiguredSpecialties] = useState<string[]>(() => {
    const value = getSettings().specialties;
    return Array.isArray(value) ? value.map((item) => String(item)) : [];
  });
  const [employeeLoadStatus, setEmployeeLoadStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [employeeLoadError, setEmployeeLoadError] = useState("");
  const [eligibleDatesByEmployee, setEligibleDatesByEmployee] = useState<Record<string, string[]>>({});
  const [scheduleEligibilityStatus, setScheduleEligibilityStatus] = useState<"loading" | "ready" | "error">("loading");
  const [scheduleEligibilityError, setScheduleEligibilityError] = useState("");
  const [eligibilityRevision, setEligibilityRevision] = useState(0);
  const [assignments, setAssignments] = useState<DailyRosterAssignment[]>([]);
  const [template, setTemplate] = useState<RosterTemplate>(defaultTemplate);
  const [selectedTypographySection, setSelectedTypographySection] = useState<TypographySection>("header");
  const [loading, setLoading] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [approval, setApproval] = useState<BackendDailyRosterApproval | null>(null);
  const [issuedDocuments, setIssuedDocuments] = useState<DailyRosterIssuedDocument[]>([]);
  const [cancelledDocuments, setCancelledDocuments] = useState<DailyRosterIssuedDocument[]>([]);
  const [documentsReady, setDocumentsReady] = useState(false);
  const [cancellationReady, setCancellationReady] = useState(false);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const isOwner = currentManager()?.role === "owner";
  const [specialtySearch, setSpecialtySearch] = useState("");
  const [employeeSearch, setEmployeeSearch] = useState("");
  const loadSequence = useRef(0);
  const employeeLoadSequence = useRef(0);
  const eligibilityLoadSequence = useRef(0);
  const eligibilityMonth = useRef("");
  const templateLoaded = useRef(false);

  useEffect(() => {
    let active = true;

    const refreshConfiguredSpecialties = () => {
      const value = getSettings().specialties;
      setConfiguredSpecialties(Array.isArray(value) ? value.map((item) => String(item)) : []);
    };

    // A fresh route load can start before the shared D1 settings view has been
    // hydrated. Fetch the authoritative ordered list instead of silently
    // falling back to alphabetical specialty ordering after a reload.
    const hydrateConfiguredSpecialties = async () => {
      try {
        const remote = await getBackendSettings();
        if (!active) return;
        setD1View({
          settings: remote,
          locations: remote.locations || [],
          admins: remote.adminAccounts || [],
        });
        const value = remote.specialties;
        setConfiguredSpecialties(Array.isArray(value) ? value.map((item) => String(item)) : []);
      } catch {
        // Keep the last known D1 view when the network is temporarily unavailable.
        // The roster's existing local ordering remains usable until the next refresh.
      }
    };

    window.addEventListener("hadir:settings-changed", refreshConfiguredSpecialties);
    window.addEventListener("hadir:d1-view-changed", refreshConfiguredSpecialties);
    refreshConfiguredSpecialties();
    void hydrateConfiguredSpecialties();

    return () => {
      active = false;
      window.removeEventListener("hadir:settings-changed", refreshConfiguredSpecialties);
      window.removeEventListener("hadir:d1-view-changed", refreshConfiguredSpecialties);
    };
  }, []);

  useEffect(() => {
    const handleTimeZoneChange = () => {
      setMonth(getCurrentMonthKey());
    };
    window.addEventListener("hadir:timezone-changed", handleTimeZoneChange);
    return () => {
      window.removeEventListener("hadir:timezone-changed", handleTimeZoneChange);
    };
  }, []);

  const isUnspecifiedSpecialty = (value: unknown) =>
    String(value || "").trim().toLocaleLowerCase() === "general";

  const specialties = useMemo(() => {
    const configuredOrder = configuredSpecialties
      .map((item) => String(item).trim()).filter((item) => Boolean(item) && !isUnspecifiedSpecialty(item));
    const order = new Map(configuredOrder.map((item, index) => [item, index]));
    return Array.from(new Set(employees.filter(isActiveDailyRosterEmployee).flatMap((employee) =>
      Array.isArray(employee.specialties) ? employee.specialties.map(String).filter((item) => !isUnspecifiedSpecialty(item)) : [],
    ))).sort((left, right) =>
      (order.get(left) ?? Number.MAX_SAFE_INTEGER) - (order.get(right) ?? Number.MAX_SAFE_INTEGER)
      || left.localeCompare(right, "ar"),
    );
  }, [employees, configuredSpecialties]);
  const specialtyOrder = useMemo(() => {
    const configuredOrder = configuredSpecialties
      .map((item) => String(item).trim()).filter((item) => Boolean(item) && !isUnspecifiedSpecialty(item));
    return Array.from(new Set([...configuredOrder, ...specialties]));
  }, [configuredSpecialties, specialties]);
  const specialtyOrderIndex = useMemo(
    () => createSpecialtyOrderIndex(specialtyOrder),
    [specialtyOrder],
  );
  const selectedSpecialtySet = useMemo(() => new Set(selectedSpecialties), [selectedSpecialties]);
  const orderedSelectedSpecialties = useMemo(
    () => sortSpecialtiesByConfiguredOrder(selectedSpecialties, configuredSpecialties),
    [selectedSpecialties, configuredSpecialties],
  );
  const filteredSpecialties = useMemo(() => specialties.filter((item) => item.toLocaleLowerCase("ar").includes(specialtySearch.trim().toLocaleLowerCase("ar"))), [specialties, specialtySearch]);
  const employeesForSpecialties = useMemo(
    () => selectedSpecialties.length
      ? employees.filter((employee) => isActiveDailyRosterEmployee(employee)
          && Array.isArray(employee.specialties)
          && employee.specialties.map(String).filter((item) => !isUnspecifiedSpecialty(item)).some((item) => selectedSpecialtySet.has(item)))
      : [],
    [employees, selectedSpecialties, selectedSpecialtySet],
  );
  const employeeById = useMemo(
    () => new Map(employees.map((employee) => [String(employee.id), employee])),
    [employees],
  );
  const monthDateKeys = useMemo(() => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return [];
    const [year, monthNumber] = month.split("-").map(Number);
    const count = new Date(year, monthNumber, 0).getDate();
    return Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
  }, [month]);
  const isEmployeeEligibleOnRosterDate = useCallback(
    (employee: Employee | null | undefined, rosterDate: string) =>
      !!employee &&
      eligibilityMonth.current === month &&
      (eligibleDatesByEmployee[String(employee.id)] || []).includes(rosterDate),
    [eligibleDatesByEmployee, month],
  );
  const calculatedAssignments = useMemo(() => {
    if (!selectedSpecialties.length || !monthDateKeys.length) return [];
    return assignments
      .filter((assignment) => {
        const employee = employeeById.get(String(assignment.employeeId));
        return selectedSpecialtySet.has(String(assignment.specialty))
          && !!employee
          && isActiveDailyRosterEmployee(employee)
          && Array.isArray(employee.specialties)
          && employee.specialties.map(String).includes(String(assignment.specialty))
          && isEmployeeEligibleOnRosterDate(employee, assignment.rosterDate);
      })
      .map((assignment) => {
        const employee = employeeById.get(String(assignment.employeeId));
        return {
          ...assignment,
          employeeName: employee?.name || assignment.employeeName,
          jobNumber: employee?.jobNumber || assignment.jobNumber,
          jobRole: employee?.jobRole || assignment.jobRole,
          phone: String(employee?.phone || assignment.phone || ""),
        };
      })
      .sort((left, right) => left.rosterDate.localeCompare(right.rosterDate)
        || (specialtyOrderIndex.get(normalizeSpecialtyOrderKey(left.specialty)) ?? Number.MAX_SAFE_INTEGER)
          - (specialtyOrderIndex.get(normalizeSpecialtyOrderKey(right.specialty)) ?? Number.MAX_SAFE_INTEGER)
        || left.sortOrder - right.sortOrder
        || String(left.employeeName || "").localeCompare(String(right.employeeName || ""), "ar"));
  }, [assignments, employeeById, monthDateKeys, selectedSpecialtySet, selectedSpecialties.length, specialtyOrderIndex, isEmployeeEligibleOnRosterDate]);
  const scheduledEmployees = useMemo(
    () => employeesForSpecialties.filter((employee) =>
      monthDateKeys.some((rosterDate) => isEmployeeEligibleOnRosterDate(employee, rosterDate)),
    ),
    [employeesForSpecialties, monthDateKeys, isEmployeeEligibleOnRosterDate],
  );
  const filteredScheduledEmployees = useMemo(() => scheduledEmployees.filter((employee) => `${employee.name} ${employee.phone || ""}`.toLocaleLowerCase("ar").includes(employeeSearch.trim().toLocaleLowerCase("ar"))), [scheduledEmployees, employeeSearch]);
  const scheduledDayCount = useCallback(
    (employee: Employee) =>
      monthDateKeys.filter((rosterDate) => isEmployeeEligibleOnRosterDate(employee, rosterDate)).length,
    [monthDateKeys, isEmployeeEligibleOnRosterDate],
  );
  const scheduleEligibilityReady =
    scheduleEligibilityStatus === "ready" && eligibilityMonth.current === month;
  const assignmentsForDocument = calculatedAssignments;

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    setError("");
    try {
      const result = await getBackendDailyRoster(month);
      if (sequence !== loadSequence.current) return;
      const loadedAssignments = result.assignments || [];
      setAssignments(loadedAssignments);
      setIssuedDocuments(result.documents || []);
      setCancelledDocuments(result.cancelledDocuments || []);
      setDocumentsReady(result.documentsReady === true);
      setCancellationReady(result.cancellationReady === true);
      const savedTemplate = result.templates?.find((item) => item.specialty === "__default__")?.configJson;
      let normalizedTemplate = defaultTemplate;
      try {
        normalizedTemplate = savedTemplate ? normalizeTemplate(JSON.parse(savedTemplate)) : defaultTemplate;
      } catch {
        normalizedTemplate = defaultTemplate;
      }
      if (!Object.keys(normalizedTemplate.savedEmployeesBySpecialty).length && loadedAssignments.length) {
        const migratedPreferences: Record<string, string[]> = {};
        for (const assignment of loadedAssignments) {
          const key = String(assignment.specialty || "").trim();
          const employeeId = String(assignment.employeeId || "").trim();
          if (!key || !employeeId) continue;
          migratedPreferences[key] = Array.from(new Set([...(migratedPreferences[key] || []), employeeId]));
        }
        normalizedTemplate = {
          ...normalizedTemplate,
          savedSpecialties: Array.from(new Set([...normalizedTemplate.savedSpecialties, ...Object.keys(migratedPreferences)])),
          savedEmployeesBySpecialty: migratedPreferences,
        };
      }
      setTemplate(normalizedTemplate);
      setSelectedSpecialties(normalizedTemplate.savedSpecialties);
      const approvalResult = await getBackendDailyRosterApproval(
        month,
        normalizedTemplate.savedSpecialties,
      ).catch(() => null);
      if (sequence !== loadSequence.current) return;
      setApproval(approvalResult);
      templateLoaded.current = true;
    } catch (cause) {
      if (sequence !== loadSequence.current) return;
      setAssignments([]);
      setError(cause instanceof Error ? cause.message : "تعذر تحميل المناوبات.");
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    void load();
    return () => { loadSequence.current += 1; };
  }, [load]);

  useEffect(() => {
    if (!templateLoaded.current) return;
    let active = true;
    getBackendDailyRosterApproval(month, selectedSpecialties)
      .then((result) => {
        if (active) setApproval(result);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [month, selectedSpecialties]);

  const loadEmployees = useCallback(async () => {
    const sequence = ++employeeLoadSequence.current;
    eligibilityMonth.current = "";
    setScheduleEligibilityStatus("loading");
    setEligibleDatesByEmployee({});
    setEmployeeLoadStatus("loading");
    setEmployeeLoadError("");
    try {
      const rows = await getBackendEmployees();
      if (sequence !== employeeLoadSequence.current) return;
      if (!Array.isArray(rows)) {
        throw new Error("استجابة قائمة الموظفين غير صالحة.");
      }
      setEmployees(rows as Employee[]);
      setEmployeeLoadStatus("loaded");
    } catch (cause) {
      if (sequence !== employeeLoadSequence.current) return;
      setEmployeeLoadStatus("error");
      setEmployeeLoadError(cause instanceof Error ? cause.message : "تعذر تحميل قائمة الموظفين.");
    }
  }, []);

  useEffect(() => {
    void loadEmployees();
    return () => { employeeLoadSequence.current += 1; };
  }, [loadEmployees]);

  useEffect(() => {
    if (employeeLoadStatus !== "loaded" || !monthDateKeys.length) return;
    const sequence = ++eligibilityLoadSequence.current;
    eligibilityMonth.current = "";
    const employeeIds = employees.map((employee) => String(employee.id || "").trim()).filter(Boolean);
    setScheduleEligibilityStatus("loading");
    setScheduleEligibilityError("");
    setEligibleDatesByEmployee({});
    if (!employeeIds.length) {
      eligibilityMonth.current = month;
      setEligibilityRevision((current) => current + 1);
      setScheduleEligibilityStatus("ready");
      return () => { eligibilityLoadSequence.current += 1; };
    }

    void getBackendDailyRosterEligibility(month, employeeIds)
      .then((eligibleDates) => {
        if (sequence !== eligibilityLoadSequence.current) return;
        eligibilityMonth.current = month;
        setEligibleDatesByEmployee(eligibleDates);
        setEligibilityRevision((current) => current + 1);
        setScheduleEligibilityStatus("ready");
      })
      .catch((cause) => {
        if (sequence !== eligibilityLoadSequence.current) return;
        setScheduleEligibilityError(
          cause instanceof Error
            ? cause.message
            : "تعذر تحميل أهلية الموظفين وفق جداول الدوام السارية.",
        );
        setScheduleEligibilityStatus("error");
      });

    return () => { eligibilityLoadSequence.current += 1; };
  }, [month, monthDateKeys.length, employeeLoadStatus, employees]);

  const employeeDirectoryReady = canSyncDailyRosterEmployees({
    status: employeeLoadStatus,
    selectedSpecialties,
    savedEmployeesBySpecialty: template.savedEmployeesBySpecialty,
    employees,
  });

  const savedSelectionSync = useRef("");

  useEffect(() => {
    if (
      !templateLoaded.current ||
      loading ||
      !monthDateKeys.length ||
      !selectedSpecialties.length ||
      !employeeDirectoryReady ||
      !scheduleEligibilityReady ||
      eligibilityMonth.current !== month
    ) return;
    const signature = JSON.stringify({
      month,
      selectedSpecialties,
      savedEmployeesBySpecialty: template.savedEmployeesBySpecialty,
      employeeIds: employees.map((employee) => String(employee.id)),
      eligibilityRevision,
    });
    if (savedSelectionSync.current === signature) return;
    const timeout = window.setTimeout(() => {
      savedSelectionSync.current = signature;
      void (async () => {
        const targetRows: Array<{
          rosterDate: string;
          specialty: string;
          employeeId: string;
          position: string;
          notes: string;
          sortOrder: number;
        }> = [];
        const targetKeys = new Set<string>();
        for (const specialty of selectedSpecialties) {
          const savedIds = new Set(template.savedEmployeesBySpecialty[specialty] || []);
          const candidates = employees.filter((employee) =>
            isActiveDailyRosterEmployee(employee)
            && savedIds.has(String(employee.id))
            && Array.isArray(employee.specialties)
            && employee.specialties.map(String).includes(specialty),
          );
          for (const employee of candidates) {
            for (const rosterDate of monthDateKeys) {
              if (!isEmployeeEligibleOnRosterDate(employee, rosterDate)) continue;
              const employeeId = String(employee.id);
              const key = `${rosterDate}|${specialty}|${employeeId}`;
              const existing = assignments.find((item) =>
                item.rosterDate === rosterDate && item.specialty === specialty && String(item.employeeId) === employeeId,
              );
              targetKeys.add(key);
              targetRows.push({
                rosterDate,
                specialty,
                employeeId,
                position: existing?.position || specialty,
                notes: existing?.notes || "",
                sortOrder: existing?.sortOrder ?? targetRows.length,
              });
            }
          }
        }
        const staleRows = assignments.filter((assignment) => {
          const employee = employeeById.get(String(assignment.employeeId));
          return selectedSpecialties.includes(String(assignment.specialty))
            && isActiveDailyRosterEmployee(employee)
            && !targetKeys.has(`${assignment.rosterDate}|${assignment.specialty}|${assignment.employeeId}`);
        },
        );
        try {
          const savedMonth = await saveBackendDailyRosterMonth({
            month,
            specialties: selectedSpecialties,
            assignments: targetRows,
            deleteAssignments: staleRows.map((assignment) => ({
              rosterDate: assignment.rosterDate,
              specialty: assignment.specialty,
              employeeId: String(assignment.employeeId),
            })),
          });
          if (savedMonth.atomic !== true) {
            await Promise.all(staleRows.map((assignment) =>
              deleteBackendDailyRosterAssignment({
                rosterDate: assignment.rosterDate,
                specialty: assignment.specialty,
                employeeId: String(assignment.employeeId),
              }),
            ));
          }
          setAssignments((current) => {
            const retained = current.filter((assignment) =>
              !selectedSpecialties.includes(String(assignment.specialty))
              || targetKeys.has(`${assignment.rosterDate}|${assignment.specialty}|${assignment.employeeId}`)
              || !isActiveDailyRosterEmployee(employeeById.get(String(assignment.employeeId))),
            );
            const merged = new Map<string, DailyRosterAssignment>(retained.map((assignment) => [
              `${assignment.rosterDate}|${assignment.specialty}|${assignment.employeeId}`,
              assignment,
            ] as const));
            for (const row of targetRows) {
              const key = `${row.rosterDate}|${row.specialty}|${row.employeeId}`;
              const employee = employeeById.get(row.employeeId);
              merged.set(key, {
                id: `${row.rosterDate}:${row.specialty}:${row.employeeId}`,
                ...row,
                employeeName: employee?.name || "",
                jobNumber: employee?.jobNumber || "",
                phone: employee?.phone || "",
              });
            }
            return Array.from(merged.values());
          });
          const refreshedApproval = await getBackendDailyRosterApproval(
            month,
            selectedSpecialties,
          ).catch(() => null);
          if (refreshedApproval) setApproval(refreshedApproval);
          setNotice("");
          setError("");
        } catch (cause) {
          savedSelectionSync.current = "";
          setError(cause instanceof Error ? cause.message : "تعذر تطبيق الاختيارات المحفوظة على أيام الشهر.");
        }
      })();
    }, 350);
    return () => window.clearTimeout(timeout);
  }, [
    month,
    monthDateKeys,
    selectedSpecialties,
    template.savedEmployeesBySpecialty,
    employees,
    assignments,
    employeeById,
    loading,
    employeeDirectoryReady,
    scheduleEligibilityReady,
    isEmployeeEligibleOnRosterDate,
    eligibilityRevision,
  ]);

  const toggleAssignment = (employee: Employee, specialty: string, checked: boolean) => {
    const employeeId = String(employee.id);
    setError("");
    setNotice("");
    setTemplate((current) => {
      const currentIds = current.savedEmployeesBySpecialty[specialty] || [];
      const nextIds = checked
        ? Array.from(new Set([...currentIds, employeeId]))
        : currentIds.filter((id) => id !== employeeId);
      return {
        ...current,
        savedSpecialties: Array.from(new Set([...current.savedSpecialties, specialty])),
        savedEmployeesBySpecialty: {
          ...current.savedEmployeesBySpecialty,
          [specialty]: nextIds,
        },
      };
    });
  };

  useEffect(() => {
    if (!templateLoaded.current) return;
    const timeout = window.setTimeout(() => {
      setSavingTemplate(true);
      setError("");
      void saveBackendDailyRosterAssignment({ specialty: "", template: { ...template, dailyPages: true } })
        .then(() => setNotice("حُفظت إعدادات مظهر الوثيقة تلقائياً."))
        .catch((cause) => setError(cause instanceof Error ? cause.message : "تعذر حفظ إعدادات الوثيقة."))
        .finally(() => setSavingTemplate(false));
    }, 650);
    return () => window.clearTimeout(timeout);
  }, [template]);

  const buildPreviewContent = (): DailyRosterDocumentContent => ({
    month,
    specialty: selectedSpecialties.join("، "),
    dailyPages: true,
    assignments: assignmentsForDocument,
    specialtyOrder,
    template,
    branding: getBranding() as DailyRosterDocumentContent["branding"],
  });

  const previewDocument = async () => {
    if (!scheduleEligibilityReady || eligibilityMonth.current !== month) {
      setError("انتظر اكتمال التحقق من جداول الدوام قبل إخراج الوثيقة.");
      return;
    }
    try {
      await openDailyRosterPrintPreview(buildPreviewContent());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذرت معاينة الوثيقة.");
    }
  };

  const issueDocument = async () => {
    if (!scheduleEligibilityReady || !selectedSpecialties.length || !assignmentsForDocument.length || !documentsReady) {
      setError("تعذر إصدار الوثيقة قبل اكتمال الأهلية ووجود تكليفات صالحة.");
      return;
    }
    setApprovalBusy(true);
    setError("");
    try {
      const result = await issueBackendDailyRosterDocument({
        month,
        specialties: selectedSpecialties,
        assignments: assignmentsForDocument.map((row) => ({
          rosterDate: row.rosterDate,
          specialty: row.specialty,
          employeeId: String(row.employeeId),
        })),
        dailyPages: true,
        template: { ...template, dailyPages: true },
        branding: getBranding(),
      });
      const document = result.document;
      setNotice("تم حفظ نسخة الوثيقة برقم " + document.documentNumber + ".");
      await downloadDailyRosterPdf({
        ...buildPreviewContent(),
        documentNumber: document.documentNumber,
        issuedAt: document.issuedAt,
      });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر إصدار وثيقة المناوبات.");
    } finally {
      setApprovalBusy(false);
    }
  };

  const cancelIssuedDocument = async (documentId: number) => {
    if (approvalBusy || !cancellationReady) return;
    if (!window.confirm("سيُسجل إلغاء الإصدار كسجل مستقل ولن تُحذف الوثيقة الأصلية. هل تريد المتابعة؟")) return;
    setApprovalBusy(true);
    setError("");
    try {
      await cancelBackendDailyRosterDocument(documentId);
      setNotice("تم تسجيل إلغاء الوثيقة دون حذف سجل الإصدار الأصلي.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر إلغاء إصدار الوثيقة.");
    } finally {
      setApprovalBusy(false);
    }
  };

  const submitForApproval = async () => {
    if (approvalBusy || !selectedSpecialties.length || !calculatedAssignments.length) {
      setError("اختر اختصاصاً وتأكد من وجود تكليفات قبل إرسال الجدول للاعتماد.");
      return;
    }
    setApprovalBusy(true);
    setError("");
    try {
      await submitBackendDailyRosterForApproval(month, selectedSpecialties);
      setApproval(await getBackendDailyRosterApproval(month, selectedSpecialties));
      setNotice("تم إرسال جدول المناوبات للاعتماد.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر إرسال الجدول للاعتماد.");
    } finally {
      setApprovalBusy(false);
    }
  };

  const approveRoster = async () => {
    if (approvalBusy || !isOwner) return;
    setApprovalBusy(true);
    setError("");
    try {
      await approveBackendDailyRoster(month);
      setApproval(await getBackendDailyRosterApproval(month));
      setNotice("تم اعتماد جدول المناوبات وتسجيل المسؤول ووقت الاعتماد.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر اعتماد جدول المناوبات.");
    } finally {
      setApprovalBusy(false);
    }
  };

  const rejectRoster = async () => {
    if (approvalBusy || !isOwner) return;
    const reason = window.prompt("اكتب سبب رفض جدول المناوبات:");
    if (!reason?.trim()) return;
    setApprovalBusy(true);
    setError("");
    try {
      await rejectBackendDailyRoster(month, reason.trim());
      setApproval(await getBackendDailyRosterApproval(month));
      setNotice("تم رفض جدول المناوبات وحفظ سبب الرفض.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر رفض جدول المناوبات.");
    } finally {
      setApprovalBusy(false);
    }
  };

  const approvalStatusLabel = approval?.status === "approved"
    ? "معتمد"
    : approval?.status === "pending"
      ? "بانتظار اعتماد المالك"
      : approval?.status === "rejected"
        ? "مرفوض"
        : "مسودة / يحتاج إلى إرسال";

  return (
    <ManagerLayout
      title="المناوبون يومياً"
      subtitle="اختيار اختصاصات وموظفين الشهر وفق جداول الدوام الفعلية"
      actions={(
        <div className="flex w-full min-w-0 flex-wrap items-center justify-start gap-2 sm:w-auto sm:justify-end">
          <details className="relative min-w-0">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
              <Printer className="h-4 w-4" />إخراج الوثيقة
              <span aria-hidden="true">⌄</span>
            </summary>
            <div className="absolute right-0 z-30 mt-2 grid w-56 max-w-[calc(100vw-2rem)] gap-1 rounded-xl border bg-popover p-2 text-popover-foreground shadow-xl">
              <button
                type="button"
                className="min-w-0 whitespace-normal break-words rounded-lg px-3 py-2 text-right text-sm leading-6 hover:bg-muted disabled:opacity-50"
                disabled={!selectedSpecialties.length || loading || !scheduleEligibilityReady}
                onClick={() => void previewDocument()}
              >
                معاينة وطباعة
              </button>
              <button
                type="button"
                className="rounded-lg px-3 py-2 text-right text-sm hover:bg-muted disabled:opacity-50"
                disabled={!selectedSpecialties.length || loading || !scheduleEligibilityReady}
                onClick={() => void (async () => {
                  setError("");
                  if (!scheduleEligibilityReady || eligibilityMonth.current !== month) {
                    setError("انتظر اكتمال التحقق من جداول الدوام قبل إخراج الوثيقة.");
                    return;
                  }
                  try {
                    await downloadDailyRosterPdf(buildPreviewContent());
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : "تعذر تنزيل ملف PDF.");
                  }
                })()}
              >
                تنزيل PDF مباشرة
              </button>
            </div>
          </details>
          <Button className="min-w-0 flex-1 whitespace-nowrap sm:flex-none" variant="outline" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`ml-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            تحديث السجلات
          </Button>
        </div>
      )}
    >
      <main dir="rtl" className="mx-auto w-full min-w-0 max-w-7xl space-y-4 pb-10 sm:space-y-5">
        <Card className="min-w-0">
          <CardHeader className="min-w-0"> 
            <CardTitle className="flex min-w-0 flex-wrap items-center gap-2 text-balance">
              <CalendarDays className="h-5 w-5 text-primary" />
              نطاق المناوبات الشهري
            </CardTitle>
            <CardDescription>
              اختر الشهر والاختصاصات المطلوبة. يحتسب Hadir أهلية كل موظف تلقائياً من جدول دوامه الفعلي في جميع أيام الشهر.
            </CardDescription>
          </CardHeader>
          <CardContent className="min-w-0 space-y-4">
            <label className="block max-w-sm space-y-1.5 text-sm font-semibold">
              الشهر
              <input type="month" className="input w-full" value={month} onChange={(event) => {
                if (event.target.value) setMonth(event.target.value);
              }} />
            </label>
            <fieldset className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <legend className="text-sm font-semibold">الاختصاصات</legend>
                <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">{selectedSpecialties.length} محدد</span>
              </div>
              <input type="search" className="input w-full" value={specialtySearch} onChange={(event) => setSpecialtySearch(event.target.value)} placeholder="ابحث عن اختصاص..." aria-label="البحث عن اختصاص" />
              {specialties.length === 0 ? (
                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">لا توجد اختصاصات مسجلة في ملفات الموظفين.</p>
              ) : filteredSpecialties.length === 0 ? (
                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">لا توجد نتائج مطابقة للبحث.</p>
              ) : (
                <div className="grid max-h-64 min-w-0 grid-cols-1 gap-2 overflow-x-hidden overflow-y-auto rounded-xl border p-3 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredSpecialties.map((item) => {
                    const checked = selectedSpecialties.includes(item);
                    const count = employees.filter((employee) => Array.isArray(employee.specialties) && employee.specialties.map(String).includes(item)).length;
                    return (
                      <label key={item} className={`flex min-w-0 cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm transition-colors hover:bg-muted/40 ${checked ? "border-primary bg-primary/5" : "border-border"}`}>
                        <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={checked} onChange={() => {
                          const next = checked ? selectedSpecialties.filter((value) => value !== item) : [...selectedSpecialties, item];
                          setSelectedSpecialties(next);
                          setTemplate((current) => {
                            const existingEmployeeIds = assignments.filter((assignment) => assignment.specialty === item).map((assignment) => String(assignment.employeeId));
                            return {
                              ...current,
                              savedSpecialties: next,
                              savedEmployeesBySpecialty: !checked ? {
                                ...current.savedEmployeesBySpecialty,
                                [item]: Array.from(new Set([...(current.savedEmployeesBySpecialty[item] || []), ...existingEmployeeIds])),
                              } : current.savedEmployeesBySpecialty,
                            };
                          });
                        }} />
                        <span className="min-w-0 flex-1 font-medium">{item}</span>
                        <span className="text-xs text-muted-foreground">{count}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </fieldset>
          </CardContent>
        </Card>

        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div role="status" className="flex items-start gap-2 rounded-xl border border-primary/30 bg-primary/5 p-3 text-sm">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <span>{notice}</span>
          </div>
        )}

        <Card className="min-w-0">
          <CardHeader className="min-w-0">
            <CardTitle className="flex min-w-0 flex-wrap items-center justify-between gap-3">
              <span className="flex items-center gap-2">
                <Check className="h-5 w-5 text-primary" />
                اعتماد جدول المناوبات
              </span>
              <span className={`rounded-full border px-3 py-1 text-xs font-bold ${approval?.status === "approved" ? "border-primary/30 bg-primary/10 text-primary" : approval?.status === "rejected" ? "border-destructive/30 bg-destructive/5 text-destructive" : "border-border bg-muted/40 text-muted-foreground"}`}>
                {approvalStatusLabel}
              </span>
            </CardTitle>
            <CardDescription>
              الإرسال للاعتماد يحفظ بصمة التكليفات المختارة. أي تعديل لاحق على هذه التكليفات يجعل الاعتماد السابق غير صالح تلقائياً.
            </CardDescription>
          </CardHeader>
          <CardContent className="min-w-0 space-y-4">
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
                <div className="text-xs text-muted-foreground">موعد الاعتماد</div>
                <div className="mt-1 text-sm font-bold" dir="ltr">
                  {approval?.deadlineAt
                    ? new Date(approval.deadlineAt).toLocaleString("ar", { timeZone: getSystemTimeZone() })
                    : "18:00 · اليوم السابق لبداية الشهر"}
                </div>
              </div>
              <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
                <div className="text-xs text-muted-foreground">التكليفات ضمن الاعتماد</div>
                <div className="mt-1 text-sm font-bold">
                  {approval?.assignmentCount ?? calculatedAssignments.length} تكليف
                </div>
              </div>
            </div>
            {approval?.stale && (
              <p className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-700 dark:text-amber-300">
                تغيرت التكليفات بعد إرسالها. يجب إرسال النسخة الحالية للاعتماد من جديد.
              </p>
            )}
            {approval?.status === "rejected" && approval.rejectionReason && (
              <p className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                سبب الرفض: {approval.rejectionReason}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {(approval?.status === "draft" || approval?.status === "rejected" || !approval) && (
                <Button
                  onClick={() => void submitForApproval()}
                  disabled={
                    approvalBusy ||
                    loading ||
                    !scheduleEligibilityReady ||
                    !selectedSpecialties.length ||
                    !calculatedAssignments.length
                  }
                >
                  {approvalBusy ? "جارٍ الإرسال…" : "إرسال للاعتماد"}
                </Button>
              )}
              {approval?.status === "pending" && !isOwner && (
                <span className="rounded-xl border border-border/70 bg-muted/20 px-3 py-2 text-sm text-muted-foreground">
                  أُرسل الجدول، وهو بانتظار اعتماد المالك.
                </span>
              )}
              {approval?.status === "pending" && isOwner && (
                <>
                  <Button onClick={() => void approveRoster()} disabled={approvalBusy}>
                    {approvalBusy ? "جارٍ التنفيذ…" : "اعتماد الجدول"}
                  </Button>
                  <Button variant="outline" onClick={() => void rejectRoster()} disabled={approvalBusy}>
                    رفض مع ذكر السبب
                  </Button>
                </>
              )}
              <Button variant="outline" onClick={() => void getBackendDailyRosterApproval(month, selectedSpecialties).then(setApproval).catch((cause) => setError(cause instanceof Error ? cause.message : "تعذر تحديث حالة الاعتماد."))} disabled={approvalBusy || loading}>
                تحديث حالة الاعتماد
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>إصدارات وثائق المناوبات</CardTitle>
            <CardDescription>تُحفظ نسخة ثابتة من بيانات الوثيقة وإعداداتها عند الإصدار. الإلغاء يسجل حدثاً مستقلاً ولا يحذف النسخة.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                onClick={() => void issueDocument()}
                disabled={approvalBusy || loading || !documentsReady || !scheduleEligibilityReady || !selectedSpecialties.length || !assignmentsForDocument.length}
              >
                إصدار الوثيقة وتنزيل PDF
              </Button>
              {!documentsReady && <span className="text-sm text-muted-foreground">ميزة حفظ الإصدارات غير متاحة حتى تكتمل تهيئة قاعدة البيانات.</span>}
            </div>
            {issuedDocuments.length === 0 ? (
              <p className="text-sm text-muted-foreground">لا توجد وثائق صادرة لهذا الشهر.</p>
            ) : (
              <div className="divide-y rounded-xl border">
                {issuedDocuments.map((document) => (
                  <div key={document.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                    <div className="min-w-0">
                      <div className="font-semibold">وثيقة رقم {document.documentNumber}</div>
                      <div className="text-xs text-muted-foreground">{document.specialty} · {document.issuedAt ? new Date(document.issuedAt).toLocaleString("ar", { timeZone: getSystemTimeZone() }) : "—"}</div>
                    </div>
                    <Button size="sm" variant="outline" disabled={approvalBusy || !cancellationReady} onClick={() => void cancelIssuedDocument(document.id)}>
                      إلغاء الإصدار
                    </Button>
                  </div>
                ))}
              </div>
            )}
            {cancelledDocuments.length > 0 && (
              <p className="text-xs text-muted-foreground">عدد الإصدارات الملغاة المسجلة: {cancelledDocuments.length}</p>
            )}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader className="min-w-0">
            <CardTitle className="flex min-w-0 flex-wrap items-center gap-2"><Users className="h-5 w-5 text-primary" />الموظفون المجدولون خلال الشهر</CardTitle>
            <CardDescription>
              يعرض Hadir الموظفين الذين يتقاطع اختصاصهم مع الاختيارات ويشملهم جدول الدوام في يوم واحد على الأقل من الشهر. اختر الموظف مرة واحدة ليُدرج تلقائياً في جميع أيام مناوباته.
            </CardDescription>
          </CardHeader>
          <CardContent className="min-w-0 space-y-4">
            <input
              type="search"
              className="input w-full min-w-0"
              value={employeeSearch}
              onChange={(event) => setEmployeeSearch(event.target.value)}
              placeholder="ابحث باسم الموظف أو رقم الهاتف..."
              aria-label="البحث عن موظف"
              disabled={
                !selectedSpecialties.length ||
                employeeLoadStatus !== "loaded" ||
                !scheduleEligibilityReady
              }
            />
            {employeeLoadStatus === "loading" ? (
              <p role="status" className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">جارٍ تحميل قائمة الموظفين؛ لن تُزامن التعيينات قبل اكتمال التحميل.</p>
            ) : employeeLoadStatus === "error" ? (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
                <span>{employeeLoadError || "تعذر تحميل قائمة الموظفين. تم إيقاف مزامنة التعيينات حفاظاً على البيانات."}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => void loadEmployees()}>
                  <RefreshCw className="ml-2 h-4 w-4" />إعادة المحاولة
                </Button>
              </div>
            ) : scheduleEligibilityStatus === "loading" ? (
              <p
                role="status"
                className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground"
              >
                جارٍ مطابقة أيام المناوبة مع جداول الدوام التاريخية السارية...
              </p>
            ) : scheduleEligibilityStatus === "error" ? (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
                <span>{scheduleEligibilityError || "تعذر التحقق من أهلية الموظفين وفق جداول الدوام السارية. أُوقفت المزامنة حفاظاً على البيانات."}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => void loadEmployees()}>
                  <RefreshCw className="ml-2 h-4 w-4" />إعادة المحاولة
                </Button>
              </div>
            ) : !employeeDirectoryReady ? (
              <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-muted-foreground">لم تكتمل مطابقة الموظفين المحفوظين مع القائمة المحمّلة. أُوقفت المزامنة ولن تُحذف أي تعيينات تلقائياً.</p>
            ) : !selectedSpecialties.length ? (
              <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">اختر اختصاصاً واحداً أو أكثر لعرض الموظفين المجدولين خلال الشهر.</p>
            ) : filteredScheduledEmployees.length === 0 ? (
              <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">لا يوجد موظفون مطابقون لبحثك ومجدولون خلال هذا الشهر.</p>
            ) : (
              <div className="space-y-3">
                {orderedSelectedSpecialties.map((specialty) => {
                  const candidates = filteredScheduledEmployees.filter((employee) => (employee.specialties || []).map(String).includes(specialty));
                  if (!candidates.length) return null;
                  return (
                    <section key={specialty} className="overflow-hidden rounded-xl border">
                      <h3 className="flex items-center justify-between gap-2 bg-muted/60 px-3 py-2 text-sm font-bold">
                        <span>{specialty}</span>
                        <span className="text-xs font-normal text-muted-foreground">{candidates.length} موظف</span>
                      </h3>
                      <div className="divide-y">
                        {candidates.map((employee) => {
                          const employeeId = String(employee.id);
                          const selected = (template.savedEmployeesBySpecialty[specialty] || []).includes(employeeId);
                          const startTime = employee.workStartTime || employee.rotationStartTime || "";
                          const endTime = employee.workEndTime || employee.rotationEndTime || "";
                          const shiftLabel = employee.scheduleType === "ROTATION" ? "مناوبة" : "دوام";
                          const days = scheduledDayCount(employee);
                          const key = specialty + "|" + employeeId;
                          return (
                            <label key={key} className={`flex min-w-0 flex-wrap items-center gap-3 p-3 transition-colors hover:bg-muted/30 ${selected ? "bg-primary/[0.03]" : ""}`}>
                              <input
                                type="checkbox"
                                className="h-5 w-5 shrink-0 accent-primary"
                                checked={selected}
                                disabled={
                                  loading ||
                                  employeeLoadStatus !== "loaded" ||
                                  !employeeDirectoryReady ||
                                  !scheduleEligibilityReady
                                }
                                onChange={(event) =>
                                  toggleAssignment(employee, specialty, event.target.checked)
                                }
                                aria-label={`اختيار ${employee.name} لاختصاص ${specialty}`}
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate font-semibold">{employee.name}</span>
                                <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                                  الرتبة - الدور: {employee.jobRole || "غير محددة"}
                                </span>
                                <span className="mt-0.5 block text-xs text-muted-foreground">{shiftLabel}{startTime && endTime ? ` · ${startTime} – ${endTime}` : ""}</span>
                              </span>
                              <span className="min-w-0 max-w-full break-all text-left text-xs text-muted-foreground" dir="ltr">{employee.phone || "—"}</span>
                              <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">{days} يوم</span>
                            </label>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
            <p className="text-xs text-muted-foreground">تعرض هذه القائمة أهلية الجدولة فقط، ولا تمثل حالة الحضور أو الغياب.</p>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardContent className="min-w-0 pt-6">
            <details className="rounded-xl border p-4">
              <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold"><Settings2 className="h-4 w-4" />إعدادات مظهر الوثيقة</summary>
              <div className="mt-4 min-w-0 space-y-4">
                <label className="block space-y-1.5 text-sm font-semibold">الجهة المخاطبة<textarea className="input min-h-14 w-full" rows={2} value={template.recipient} onChange={(event) => setTemplate((current) => ({ ...current, recipient: event.target.value }))} maxLength={300} placeholder="مثال: إلى السيد/ة …" /></label>
                <label className="block space-y-1.5 text-sm font-semibold">عنوان الوثيقة<textarea className="input min-h-14 w-full" rows={2} value={template.title} maxLength={160} onChange={(event) => setTemplate((current) => ({ ...current, title: event.target.value }))} /></label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1.5 text-sm font-semibold">الترويسة العربية<textarea className="input min-h-20 w-full" value={template.headerRight} onChange={(event) => setTemplate((current) => ({ ...current, headerRight: event.target.value }))} maxLength={500} placeholder="اختياري؛ يستخدم اسم الجهة من الإعدادات عند تركه فارغاً" /></label>
                  <label className="space-y-1.5 text-sm font-semibold">الترويسة الإنجليزية<textarea className="input min-h-20 w-full" dir="ltr" value={template.headerLeft} onChange={(event) => setTemplate((current) => ({ ...current, headerLeft: event.target.value }))} maxLength={500} placeholder="اختياري" /></label>
                </div>
                <fieldset className="space-y-3 rounded-lg border p-3">
                  <legend className="px-1 text-sm font-semibold">التوقيع — مطابق لقالب Wathaeqi</legend>
                  <p className="text-xs leading-5 text-muted-foreground">يظهر التوقيع أسفل الجدول مباشرة بمحاذاة اليسار، مع مسافة بسيطة، بسطرين: رتبة المسؤول واسمه، ثم صفته واسم الوحدة. تُحفظ هذه البيانات ضمن إعدادات مظهر الوثيقة.</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1.5 text-sm font-semibold">رتبة رئيس الوحدة<textarea className="input min-h-14 w-full" rows={2} value={template.signerRank} onChange={(event) => setTemplate((current) => ({ ...current, signerRank: event.target.value }))} maxLength={160} /></label>
                    <label className="space-y-1.5 text-sm font-semibold">اسم رئيس الوحدة<textarea className="input min-h-14 w-full" rows={2} value={template.signerName} onChange={(event) => setTemplate((current) => ({ ...current, signerName: event.target.value }))} maxLength={160} /></label>
                    <label className="space-y-1.5 text-sm font-semibold">صفة المسؤول<textarea className="input min-h-14 w-full" rows={2} value={template.signerRole} onChange={(event) => setTemplate((current) => ({ ...current, signerRole: event.target.value }))} maxLength={160} /></label>
                    <label className="space-y-1.5 text-sm font-semibold">اسم الوحدة<textarea className="input min-h-14 w-full" rows={2} value={template.signerUnit} onChange={(event) => setTemplate((current) => ({ ...current, signerUnit: event.target.value }))} maxLength={160} /></label>
                  </div>
                </fieldset>
                <fieldset className="space-y-3 rounded-lg border p-3">
                  <legend className="px-1 text-sm font-semibold">تنسيق الخط العام للوثيقة</legend>
                  <p className="text-xs leading-5 text-muted-foreground">اختر الجزء الذي تريد تنسيقه، ثم حدّد نوع الخط وحجمه وسماكته. تنسيق التاريخ يطبّق على التاريخين الهجري والميلادي معاً.</p>
                  <label className="block space-y-1.5 text-sm font-semibold">الجزء المراد تنسيقه
                    <select className="input w-full" value={selectedTypographySection} onChange={(event) => setSelectedTypographySection(event.target.value as TypographySection)}>
                      <option value="header">الترويسة</option>
                      <option value="table">الجدول</option>
                      <option value="text">النص</option>
                      <option value="date">التاريخ</option>
                      <option value="watermark">نص العلامة الأمنية</option>
                    </select>
                  </label>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="space-y-1.5 text-sm font-semibold">نوع الخط
                      <select className="input w-full" value={template.sectionTypography[selectedTypographySection].fontFamily} onChange={(event) => setTemplate((current) => ({ ...current, sectionTypography: { ...current.sectionTypography, [selectedTypographySection]: { ...current.sectionTypography[selectedTypographySection], fontFamily: event.target.value as TypographyStyle["fontFamily"] } } }))}>
                        <option value="Amiri">Amiri</option><option value="Aref Ruqaa">Aref Ruqaa</option>
                      </select>
                    </label>
                    <label className="space-y-1.5 text-sm font-semibold">حجم الخط (pt)
                      <NumericSettingInput min={8} max={24} step={0.5} className="input w-full" value={template.sectionTypography[selectedTypographySection].fontSize} onCommit={(fontSize) => setTemplate((current) => ({ ...current, sectionTypography: { ...current.sectionTypography, [selectedTypographySection]: { ...current.sectionTypography[selectedTypographySection], fontSize } } }))} />
                    </label>
                    <label className="space-y-1.5 text-sm font-semibold">سماكة الخط
                      <select className="input w-full" value={template.sectionTypography[selectedTypographySection].fontWeight} onChange={(event) => setTemplate((current) => ({ ...current, sectionTypography: { ...current.sectionTypography, [selectedTypographySection]: { ...current.sectionTypography[selectedTypographySection], fontWeight: event.target.value as TypographyStyle["fontWeight"] } } }))}>
                        <option value="400">عادي</option><option value="700">عريض</option>
                      </select>
                    </label>
                  </div>
                </fieldset>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1.5 text-sm font-semibold">نص العلامة المائية<input className="input w-full" value={template.watermarkText} onChange={(event) => setTemplate((current) => ({ ...current, watermarkText: event.target.value }))} maxLength={100} /></label>
                  <label className="space-y-1.5 text-sm font-semibold">شفافية العلامة المائية<NumericSettingInput min={0} max={30} className="input w-full" value={template.watermarkOpacity} onCommit={(watermarkOpacity) => setTemplate((current) => ({ ...current, watermarkOpacity }))} /></label>
                </div>
                <label className="block space-y-1.5 text-sm font-semibold">مقياس العلامة المائية (%)<NumericSettingInput min={40} max={180} className="input w-full" value={template.watermarkScale} onCommit={(watermarkScale) => setTemplate((current) => ({ ...current, watermarkScale }))} /></label>
                <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                  <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-primary" checked={template.showLogo} onChange={(event) => setTemplate((current) => ({ ...current, showLogo: event.target.checked }))} />إظهار الشعار من إعدادات المؤسسة</label>
                  <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-primary" checked={template.watermark} onChange={(event) => setTemplate((current) => ({ ...current, watermark: event.target.checked }))} />تفعيل العلامة المائية</label>
                  <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-primary" checked={template.showWatermarkText} onChange={(event) => setTemplate((current) => ({ ...current, showWatermarkText: event.target.checked }))} />إظهار النص المائي</label>
                </div>
                <p className="text-xs leading-6 text-muted-foreground">تُصدر كل وثيقة شهرية بورقة A4 لكل يوم، بما في ذلك الأيام الخالية. اسما الموقّع وصفته إعدادات عرض ولا يثبتان اعتماداً أو هوية موقّع مسجلة.</p>
                <div role="status" aria-live="polite" className="border-t pt-3 text-xs text-muted-foreground">
                  {savingTemplate ? "جارٍ حفظ إعدادات المظهر…" : "تُحفظ التعديلات تلقائياً بعد التوقف عن الكتابة."}
                </div>
              </div>
            </details>
          </CardContent>
        </Card>
      </main>
    </ManagerLayout>
  );
}
