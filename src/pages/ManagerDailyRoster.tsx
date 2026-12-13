import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ManagerLayout from "@/components/layout/ManagerLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getEmployees, getSettings } from "@/lib/storage";
import {
  getBackendCompanyLogoUrl,
  getBackendDailyRoster,
  cancelBackendDailyRosterDocument,
  getBackendEmployees,
  issueBackendDailyRosterDocument,
  saveBackendDailyRosterAssignment,
  saveBackendDailyRosterMonth,
  deleteBackendDailyRosterAssignment,
  type DailyRosterAssignment,
  type DailyRosterIssuedDocument,
} from "@/lib/backend";
import { isEmployeeScheduledOnDate } from "@/lib/schedule";
import {
  buildDailyRosterDocument,
  downloadDailyRosterPdf,
  openDailyRosterPrintPreview,
  type DailyRosterDocumentContent,
} from "@/lib/dailyRosterDocument";
import { getSystemTimeZone } from "@/lib/systemTimezone";
import {
  AlertCircle,
  CalendarDays,
  Check,
  Clock3,
  Download,
  FileCheck2,
  FileText,
  Printer,
  RefreshCw,
  Settings2,
  Users,
  XCircle,
} from "lucide-react";
import type { Employee } from "@/types";

type ColumnKey = "name" | "position" | "phone" | "notes";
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
  dateFontFamily: "Amiri" | "Aref Ruqaa";
  dateFontSize: number;
  dateFontWeight: "400" | "700";
};

type RosterSnapshot = {
  month?: string;
  specialty?: string;
  specialties?: string[];
  dailyPages?: boolean;
  assignments?: DailyRosterAssignment[];
  template?: Partial<RosterTemplate>;
  branding?: Record<string, unknown>;
  issuedAt?: string;
};

const today = new Date();
const monthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
const dateKey = `${monthKey}-${String(today.getDate()).padStart(2, "0")}`;
const columnLabels: Record<ColumnKey, string> = {
  name: "اسم الموظف",
  position: "الاختصاص",
  phone: "رقم الهاتف",
  notes: "ملاحظات",
};
const defaultTemplate: RosterTemplate = {
  title: "جدول المناوبات اليومية",
  columns: ["name", "position", "phone", "notes"],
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
  dateFontFamily: "Amiri",
  dateFontSize: 14,
  dateFontWeight: "700",
};

function formatDay(dateValue: string): string {
  const date = new Date(`${dateValue}T12:00:00`);
  if (Number.isNaN(date.getTime())) return dateValue;
  return new Intl.DateTimeFormat("ar-SY-u-ca-gregory", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: getSystemTimeZone(),
  }).format(date);
}

function formatIssuedAt(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat("ar-SY-u-ca-gregory", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: getSystemTimeZone(),
  }).format(date);
}

function normalizeTemplate(value: unknown): RosterTemplate {
  if (!value || typeof value !== "object" || Array.isArray(value)) return defaultTemplate;
  const config = value as Record<string, unknown>;
  const validColumns = Array.isArray(config.columns)
    ? config.columns.filter((column): column is ColumnKey =>
        column === "name" || column === "position" || column === "phone" || column === "notes",
      )
    : defaultTemplate.columns;
  return {
    title: typeof config.title === "string" ? config.title : defaultTemplate.title,
    columns: Array.from(new Set([...validColumns, "phone", "notes"])) as ColumnKey[],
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
    dateFontFamily: config.dateFontFamily === "Aref Ruqaa" ? "Aref Ruqaa" : "Amiri",
    dateFontSize: typeof config.dateFontSize === "number" ? Math.max(8, Math.min(24, config.dateFontSize)) : defaultTemplate.dateFontSize,
    dateFontWeight: config.dateFontWeight === "400" ? "400" : "700",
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

function snapshotDocument(document: DailyRosterIssuedDocument): DailyRosterDocumentContent {
  let snapshot: RosterSnapshot = {};
  try {
    snapshot = JSON.parse(document.snapshotJson) as RosterSnapshot;
  } catch {
    throw new Error("تعذرت قراءة النسخة المحفوظة من الوثيقة.");
  }
  return {
    month: String(snapshot.month || document.month),
    specialty: String(snapshot.specialty ?? document.specialty),
    dailyPages: snapshot.dailyPages === true,
    assignments: Array.isArray(snapshot.assignments) ? snapshot.assignments : [],
    documentNumber: document.documentNumber,
    issuedAt: document.issuedAt || snapshot.issuedAt,
    template: normalizeTemplate(snapshot.template),
    branding: (snapshot.branding || {}) as DailyRosterDocumentContent["branding"],
  };
}

export default function ManagerDailyRoster() {
  const [month, setMonth] = useState(monthKey);
  const [date, setDate] = useState(dateKey);
  const [selectedSpecialties, setSelectedSpecialties] = useState<string[]>([]);
  const [employees, setEmployees] = useState<Employee[]>(getEmployees());
  const [assignments, setAssignments] = useState<DailyRosterAssignment[]>([]);
  const [documents, setDocuments] = useState<DailyRosterIssuedDocument[]>([]);
  const [cancelledDocuments, setCancelledDocuments] = useState<DailyRosterIssuedDocument[]>([]);
  const [documentsReady, setDocumentsReady] = useState(true);
  const [cancellationReady, setCancellationReady] = useState(true);
  const [template, setTemplate] = useState<RosterTemplate>(defaultTemplate);
  const [loading, setLoading] = useState(false);
  const [savingAssignmentKeys, setSavingAssignmentKeys] = useState<string[]>([]);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const loadSequence = useRef(0);
  const templateLoaded = useRef(false);

  const specialties = useMemo(
    () => Array.from(new Set(employees.flatMap((employee) =>
      Array.isArray(employee.specialties) ? employee.specialties.map(String) : [],
    ))).sort((left, right) => left.localeCompare(right, "ar")),
    [employees],
  );
  const selectedSpecialtySet = useMemo(() => new Set(selectedSpecialties), [selectedSpecialties]);
  const employeesForSpecialties = useMemo(
    () => selectedSpecialties.length
      ? employees.filter((employee) => Array.isArray(employee.specialties)
          && employee.specialties.map(String).some((item) => selectedSpecialtySet.has(item)))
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
  const calculatedAssignments = useMemo(() => {
    if (!selectedSpecialties.length || !monthDateKeys.length) return [];
    return assignments
      .filter((assignment) => {
        const employee = employeeById.get(String(assignment.employeeId));
        return selectedSpecialtySet.has(String(assignment.specialty))
          && !!employee
          && Array.isArray(employee.specialties)
          && employee.specialties.map(String).includes(String(assignment.specialty))
          && isEmployeeScheduledOnDate(employee, assignment.rosterDate, getSystemTimeZone());
      })
      .map((assignment) => {
        const employee = employeeById.get(String(assignment.employeeId));
        return {
          ...assignment,
          employeeName: employee?.name || assignment.employeeName,
          jobNumber: employee?.jobNumber || assignment.jobNumber,
          phone: String(employee?.phone || assignment.phone || ""),
        };
      })
      .sort((left, right) => left.rosterDate.localeCompare(right.rosterDate)
        || left.specialty.localeCompare(right.specialty, "ar")
        || left.sortOrder - right.sortOrder
        || String(left.employeeName || "").localeCompare(String(right.employeeName || ""), "ar"));
  }, [assignments, employeeById, monthDateKeys, selectedSpecialtySet, selectedSpecialties.length]);
  const dayAssignments = useMemo(
    () => calculatedAssignments.filter((assignment) => assignment.rosterDate === date),
    [calculatedAssignments, date],
  );
  const scheduledEmployees = useMemo(
    () => date ? employeesForSpecialties.filter((employee) => isEmployeeScheduledOnDate(employee, date, getSystemTimeZone())) : [],
    [date, employeesForSpecialties],
  );
  const calculatedAssignmentKeys = useMemo(
    () => new Set(calculatedAssignments.map((assignment) => `${assignment.rosterDate}|${assignment.specialty}|${assignment.employeeId}`)),
    [calculatedAssignments],
  );
  const hiddenLegacyAssignmentCount = useMemo(
    () => assignments.filter((assignment) => !calculatedAssignmentKeys.has(`${assignment.rosterDate}|${assignment.specialty}|${assignment.employeeId}`)).length,
    [assignments, calculatedAssignmentKeys],
  );
  const availablePositions = useMemo(
    () => Array.from(new Set(calculatedAssignments
      .map((assignment) => String(assignment.specialty || "").trim())
      .concat(employeesForSpecialties.flatMap((employee) => Array.isArray(employee.specialties) ? employee.specialties.map(String) : []))
      .filter(Boolean))).sort((left, right) => left.localeCompare(right, "ar")),
    [calculatedAssignments, employeesForSpecialties],
  );
  const visibleAssignments = useMemo(
    () => calculatedAssignments.filter((assignment) => !template.visiblePositions.length
      || template.visiblePositions.includes(String(assignment.specialty || ""))),
    [calculatedAssignments, template.visiblePositions],
  );
  const monthSummary = useMemo(() => {
    const summary = new Map<string, { name: string; specialty: string; days: Set<string> }>();
    visibleAssignments.forEach((assignment) => {
      const key = `${assignment.employeeId}:${assignment.specialty}`;
      const row = summary.get(key) || {
        name: assignment.employeeName || "اسم غير متاح",
        specialty: assignment.specialty,
        days: new Set<string>(),
      };
      row.days.add(assignment.rosterDate);
      summary.set(key, row);
    });
    return Array.from(summary.values())
      .map((row) => ({ ...row, count: row.days.size }))
      .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name, "ar"));
  }, [visibleAssignments]);
  const assignmentsForDocument = visibleAssignments;

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    setError("");
    try {
      const result = await getBackendDailyRoster(month);
      if (sequence !== loadSequence.current) return;
      const loadedAssignments = result.assignments || [];
      setAssignments(loadedAssignments);
      setDocuments(result.documents || []);
      setCancelledDocuments(result.cancelledDocuments || []);
      setDocumentsReady(result.documentsReady !== false);
      setCancellationReady(result.cancellationReady !== false);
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
      templateLoaded.current = true;
    } catch (cause) {
      if (sequence !== loadSequence.current) return;
      setAssignments([]);
      setDocuments([]);
      setCancelledDocuments([]);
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
    let alive = true;
    getBackendEmployees()
      .then((rows) => { if (alive && Array.isArray(rows)) setEmployees(rows as Employee[]); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);

  const savedSelectionSync = useRef("");

  useEffect(() => {
    if (!templateLoaded.current || loading || !monthDateKeys.length || !selectedSpecialties.length) return;
    const signature = JSON.stringify({
      month,
      selectedSpecialties,
      savedEmployeesBySpecialty: template.savedEmployeesBySpecialty,
      employeeIds: employees.map((employee) => String(employee.id)),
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
            savedIds.has(String(employee.id))
            && Array.isArray(employee.specialties)
            && employee.specialties.map(String).includes(specialty),
          );
          for (const employee of candidates) {
            for (const rosterDate of monthDateKeys) {
              if (!isEmployeeScheduledOnDate(employee, rosterDate, getSystemTimeZone())) continue;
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
        const staleRows = assignments.filter((assignment) =>
          selectedSpecialties.includes(String(assignment.specialty))
          && !targetKeys.has(`${assignment.rosterDate}|${assignment.specialty}|${assignment.employeeId}`),
        );
        try {
          await saveBackendDailyRosterMonth({
            month,
            specialties: selectedSpecialties,
            assignments: targetRows,
          });
          await Promise.all(staleRows.map((assignment) => deleteBackendDailyRosterAssignment({
            rosterDate: assignment.rosterDate,
            specialty: assignment.specialty,
            employeeId: String(assignment.employeeId),
          })));
          setAssignments((current) => {
            const retained = current.filter((assignment) =>
              !selectedSpecialties.includes(String(assignment.specialty))
              || targetKeys.has(`${assignment.rosterDate}|${assignment.specialty}|${assignment.employeeId}`),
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
          setNotice("حُفظت الاختيارات الدائمة وطُبقت تلقائياً على أيام الشهر التي يشملها دوام الموظفين.");
          setError("");
        } catch (cause) {
          savedSelectionSync.current = "";
          setError(cause instanceof Error ? cause.message : "تعذر تطبيق الاختيارات المحفوظة على أيام الشهر.");
        }
      })();
    }, 350);
    return () => window.clearTimeout(timeout);
  }, [month, monthDateKeys, selectedSpecialties, template.savedEmployeesBySpecialty, employees, assignments, employeeById, loading]);

  const toggleAssignment = (employee: Employee, specialty: string, checked: boolean) => {
    const employeeId = String(employee.id);
    if (!date || !date.startsWith(`${month}-`) || !isEmployeeScheduledOnDate(employee, date, getSystemTimeZone())) {
      setError("لا يمكن اختيار موظف لا يشمله جدول العمل في التاريخ المحدد.");
      return;
    }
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

  const saveAssignmentNotes = async (employee: Employee, specialty: string, value: string) => {
    const employeeId = String(employee.id);
    const key = `${date}|${specialty}|${employeeId}`;
    if (savingAssignmentKeys.includes(key)) return;
    setSavingAssignmentKeys((current) => [...current, key]);
    setError("");
    try {
      await saveBackendDailyRosterAssignment({
        rosterDate: date,
        specialty,
        employeeId,
        position: specialty,
        notes: value.trim(),
        sortOrder: assignments.find((item) => item.rosterDate === date && item.specialty === specialty && item.employeeId === employeeId)?.sortOrder || 0,
      });
      setAssignments((current) => current.map((item) => item.rosterDate === date && item.specialty === specialty && item.employeeId === employeeId ? { ...item, notes: value.trim() } : item));
      setNotice("تم حفظ الملاحظات تلقائياً.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر حفظ الملاحظات.");
      await load();
    } finally {
      setSavingAssignmentKeys((current) => current.filter((item) => item !== key));
    }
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
    template,
    branding: getBranding() as DailyRosterDocumentContent["branding"],
  });

  const previewDocument = async () => {
    try {
      await openDailyRosterPrintPreview(buildPreviewContent());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذرت معاينة الوثيقة.");
    }
  };

  const issueDocument = async () => {
    if (!selectedSpecialties.length) {
      setError("اختر اختصاصاً واحداً على الأقل لإصدار وثيقة الشهر.");
      return;
    }
    if (!documentsReady) {
      setError("سجل الوثائق غير مهيأ على الخادم بعد. يلزم تطبيق ترحيل قاعدة البيانات 0052.");
      return;
    }
    setIssuing(true);
    setError("");
    setNotice("");
    try {
      const issued = await issueBackendDailyRosterDocument({
        month,
        specialty: selectedSpecialties.length === 1 ? selectedSpecialties[0] : "",
        specialties: selectedSpecialties,
        assignments: assignmentsForDocument.map(({ rosterDate, specialty: rowSpecialty, employeeId }) => ({
          rosterDate, specialty: rowSpecialty, employeeId,
        })),
        dailyPages: true,
        template: { ...template, dailyPages: true },
        branding: getBranding(),
      });
      setNotice(`أُصدرت وثيقة الشهر ${issued.document.documentNumber} بعدد ${monthDateKeys.length} صفحة يومية. الإصدار لا يسجل اعتماداً إدارياً.`);
      await load();
      try {
        await downloadDailyRosterPdf(snapshotDocument(issued.document));
      } catch (pdfError) {
        setError(`حُفظ الإصدار ${issued.document.documentNumber}، لكن تعذر تنزيل PDF: ${pdfError instanceof Error ? pdfError.message : "خطأ غير معروف"}. يمكنك إعادة تنزيله من سجل الإصدارات.`);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر إصدار الوثيقة.");
    } finally {
      setIssuing(false);
    }
  };

  const downloadIssuedDocument = async (document: DailyRosterIssuedDocument) => {
    setDownloadingId(document.id);
    setError("");
    try {
      await downloadDailyRosterPdf(snapshotDocument(document));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر تنزيل الوثيقة.");
    } finally {
      setDownloadingId(null);
    }
  };

  const previewIssuedDocument = async (document: DailyRosterIssuedDocument) => {
    try {
      await openDailyRosterPrintPreview(snapshotDocument(document));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذرت معاينة الوثيقة.");
    }
  };

  const cancelIssuedDocument = async (document: DailyRosterIssuedDocument) => {
    const confirmed = window.confirm(`هل تريد إلغاء الإصدار ${document.documentNumber}؟ سيختفي من الإصدارات النشطة ويبقى محفوظاً في سجل الإصدارات الملغاة.`);
    if (!confirmed) return;
    setCancellingId(document.id);
    setError("");
    setNotice("");
    try {
      await cancelBackendDailyRosterDocument(document.id);
      setNotice(`تم إلغاء الإصدار ${document.documentNumber} مع الاحتفاظ بسجله.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر إلغاء الإصدار.");
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <ManagerLayout
      title="المناوبون يومياً"
      subtitle="إسناد المناوبة حسب دوام الموظفين الفعلي وإصدار نسخة وثيقة محفوظة"
      actions={(
        <Button variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`ml-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          تحديث السجلات
        </Button>
      )}
    >
      <main dir="rtl" className="mx-auto max-w-7xl space-y-5 pb-10">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarDays className="h-5 w-5 text-primary" />
              اختر نطاق العمل
            </CardTitle>
            <CardDescription>
              حدد الشهر واختصاصاً واحداً أو أكثر ثم التاريخ. يحسب Hadir أهلية كل موظف من جدول دوامه الفعلي لذلك اليوم التقويمي.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className="space-y-1.5 text-sm font-semibold">
              الشهر
              <input
                type="month"
                className="input w-full"
                value={month}
                onChange={(event) => {
                  const nextMonth = event.target.value;
                  if (!nextMonth) return;
                  setMonth(nextMonth);
                  setDate(`${nextMonth}-01`);
                }}
              />
            </label>
            <fieldset className="space-y-1.5 text-sm font-semibold">
              <legend>الاختصاصات (متعدد الاختيار)</legend>
              {specialties.length === 0 ? (
                <p className="rounded-lg border border-dashed p-3 text-xs font-normal text-muted-foreground">لا توجد اختصاصات مسجلة في ملفات الموظفين.</p>
              ) : (
                <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto rounded-lg border p-2">
                  {specialties.map((item) => {
                    const checked = selectedSpecialties.includes(item);
                    return <label key={item} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${checked ? "border-primary/50 bg-primary/5" : ""}`}>
                      <input type="checkbox" className="h-4 w-4 accent-primary" checked={checked} onChange={() => {
                        const next = checked ? selectedSpecialties.filter((value) => value !== item) : [...selectedSpecialties, item];
                        setSelectedSpecialties(next);
                        setTemplate((current) => {
                          const existingEmployeeIds = assignments
                            .filter((assignment) => assignment.specialty === item)
                            .map((assignment) => String(assignment.employeeId));
                          return {
                            ...current,
                            savedSpecialties: next,
                            savedEmployeesBySpecialty: !checked
                              ? {
                                  ...current.savedEmployeesBySpecialty,
                                  [item]: Array.from(new Set([...(current.savedEmployeesBySpecialty[item] || []), ...existingEmployeeIds])),
                                }
                              : current.savedEmployeesBySpecialty,
                          };
                        });
                      }} />
                      {item}
                    </label>;
                  })}
                </div>
              )}
            </fieldset>
            <label className="space-y-1.5 text-sm font-semibold">
              اليوم
              <input
                type="date"
                className="input w-full"
                value={date}
                min={`${month}-01`}
                max={monthDateKeys[monthDateKeys.length - 1] || `${month}-01`}
                onChange={(event) => setDate(event.target.value)}
              />
              <span className="block text-xs font-normal text-muted-foreground">{formatDay(date)}</span>
            </label>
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

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Users className="h-5 w-5 text-primary" />الموظفون المطابقون للاختصاص ودوام اليوم</CardTitle>
            <CardDescription>
              يبحث Hadir تلقائياً عن أصحاب الاختصاصات المحددة ويعرض من يشملهم جدول العمل في اليوم المختار. احفظ الموظف مرة واحدة بإشارة الاختيار؛ وسيُدرج تلقائياً في بقية أيام الشهر التي يكون فيها مجدولاً.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {!selectedSpecialties.length ? (
              <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">اختر اختصاصاً لبدء البحث عن موظفيه المجدولين في هذا اليوم.</p>
            ) : scheduledEmployees.length === 0 ? (
              <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">لا يوجد موظف من الاختصاصات المحددة مجدول للعمل في هذا التاريخ.</p>
            ) : (
              <div className="space-y-2">
                {selectedSpecialties.map((specialty) => {
                  const candidates = scheduledEmployees.filter((employee) => (employee.specialties || []).map(String).includes(specialty));
                  if (!candidates.length) return null;
                  return (
                    <section key={specialty} className="overflow-hidden rounded-xl border">
                      <h3 className="bg-muted/60 px-3 py-2 text-sm font-bold">{specialty}</h3>
                      <div className="divide-y">
                        {candidates.map((employee) => {
                          const employeeId = String(employee.id);
                          const assignment = dayAssignments.find((item) => item.employeeId === employeeId && item.specialty === specialty);
                          const key = `${date}|${specialty}|${employeeId}`;
                          const isSaving = savingAssignmentKeys.includes(key);
                          const startTime = employee.workStartTime || employee.rotationStartTime || "";
                          const endTime = employee.workEndTime || employee.rotationEndTime || "";
                          const shiftLabel = employee.scheduleType === "ROTATION" ? "مناوبة" : "دوام";
                          return (
                            <div key={key} className="flex min-w-0 items-center gap-3 p-3 transition-colors hover:bg-muted/30">
                              <input type="checkbox" className="h-5 w-5 shrink-0 accent-primary" checked={!!assignment || (template.savedEmployeesBySpecialty[specialty] || []).includes(employeeId)} disabled={loading || isSaving} onChange={(event) => void toggleAssignment(employee, specialty, event.target.checked)} aria-label={`اختيار ${employee.name} لاختصاص ${specialty}`} />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate font-semibold">{employee.name}</span>
                                <span className="mt-0.5 block text-xs text-muted-foreground">{shiftLabel}{startTime && endTime ? ` · ${startTime} – ${endTime}` : ""}</span>
                              </span>
                              <span className="shrink-0 text-left text-xs text-muted-foreground" dir="ltr">{employee.phone || "—"}</span>
                              {assignment && <textarea className="input min-h-9 w-28 resize-y text-xs sm:w-40" rows={1} maxLength={1000} defaultValue={assignment.notes || ""} placeholder="ملاحظات" aria-label={`ملاحظات ${employee.name}`} disabled={isSaving || loading} onBlur={(event) => { if (event.currentTarget.value.trim() !== (assignment.notes || "")) void saveAssignmentNotes(employee, specialty, event.currentTarget.value); }} />}
                              {isSaving && <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-primary" aria-label="جارٍ الحفظ" />}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
            <p className="text-xs text-muted-foreground">لا تعرض هذه القائمة حالة حضور أو غياب؛ إنها تعرض فقط مطابقة الاختصاص مع يوم العمل المجدول.</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2"><Clock3 className="h-5 w-5 text-primary" />اختيارات الإدارة ليوم {formatDay(date)}</CardTitle>
                <CardDescription>تُحفظ قائمة الموظفين المختارين لكل اختصاص تلقائياً، ويطبقها النظام على جميع أيام الشهر التي يشملها جدول عمل الموظف. إلغاء الإشارة يزيله من القائمة المحفوظة.</CardDescription>
              </div>
              <span className="inline-flex w-fit items-center rounded-full border px-3 py-1 text-xs font-semibold text-muted-foreground">{dayAssignments.length} موظف محدد</span>
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {loading ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed p-6 text-sm text-muted-foreground"><RefreshCw className="h-4 w-4 animate-spin" />جارٍ تحميل الاختيارات المحفوظة…</div>
            ) : dayAssignments.length === 0 ? (
              <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">لم تحدد الإدارة أي موظف لهذا اليوم بعد.</p>
            ) : (
              <div className="divide-y rounded-xl border">
                {dayAssignments.map((assignment) => (
                  <div key={assignment.id || `${assignment.rosterDate}:${assignment.specialty}:${assignment.employeeId}`} className="flex flex-wrap items-center justify-between gap-2 p-3">
                    <div className="min-w-0"><p className="truncate font-semibold">{assignment.employeeName || "اسم غير متاح"}</p><p className="text-xs text-muted-foreground">{assignment.specialty}</p></div>
                    <div className="text-left text-xs text-muted-foreground"><p dir="ltr">{assignment.phone || "—"}</p>{assignment.notes && <p className="mt-1 break-words">{assignment.notes}</p>}</div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>ملخص الشهر والوثيقة</CardTitle>
            <CardDescription>تتطابق القائمة والملخص والوثيقة مع حساب الدوام اليومي نفسه. المعاينة لا تصدر رقماً؛ يصدر الرقم من سجل الوثائق عند حفظ لقطة ثابتة.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">صفحات الأيام</p><p className="mt-1 text-2xl font-bold">{monthDateKeys.length}</p></div>
              <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">التكليفات التي اختارتها الإدارة</p><p className="mt-1 text-2xl font-bold">{assignmentsForDocument.length}</p></div>
              <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">الموظفون المشمولون</p><p className="mt-1 text-2xl font-bold">{new Set(assignmentsForDocument.map((item) => item.employeeId)).size}</p></div>
              <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">الاعتماد ووقت المناوبة</p><p className="mt-1 text-sm font-semibold">غير مسجلين في Hadir</p></div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => void previewDocument()} disabled={!selectedSpecialties.length || !monthDateKeys.length}>
                <Printer className="ml-2 h-4 w-4" />معاينة وطباعة
              </Button>
              <Button type="button" onClick={() => void issueDocument()} disabled={issuing || loading || !selectedSpecialties.length || !monthDateKeys.length || !documentsReady}>
                <FileCheck2 className="ml-2 h-4 w-4" />
                {issuing ? "جارٍ إصدار النسخة…" : "إصدار الوثيقة وتنزيل PDF"}
              </Button>
            </div>
            {!documentsReady && (
              <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">إصدار الوثائق غير مفعّل على قاعدة البيانات الحالية لأن ترحيل 0052 لم يُطبّق. لم يُنفذ ترحيل بعيد ضمن هذه المهمة.</p>
            )}

            <details className="rounded-xl border p-4">
              <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold"><Settings2 className="h-4 w-4" />إعدادات مظهر الوثيقة</summary>
              <div className="mt-4 space-y-4">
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
                <fieldset className="space-y-2 rounded-lg border p-3">
                  <legend className="px-1 text-sm font-semibold">تنسيق التاريخين الهجري والميلادي</legend>
                  <p className="text-xs text-muted-foreground">يُطبّق الخط والحجم والسماكة نفسها على التاريخين معاً.</p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="space-y-1.5 text-sm font-semibold">نوع الخط
                      <select className="input w-full" value={template.dateFontFamily} onChange={(event) => setTemplate((current) => ({ ...current, dateFontFamily: event.target.value as RosterTemplate["dateFontFamily"] }))}>
                        <option value="Amiri">Amiri</option><option value="Aref Ruqaa">Aref Ruqaa</option>
                      </select>
                    </label>
                    <label className="space-y-1.5 text-sm font-semibold">حجم الخط (pt)
                      <input type="number" min="8" max="24" className="input w-full" value={template.dateFontSize} onChange={(event) => setTemplate((current) => ({ ...current, dateFontSize: Math.max(8, Math.min(24, Number(event.target.value))) }))} />
                    </label>
                    <label className="space-y-1.5 text-sm font-semibold">سماكة الخط
                      <select className="input w-full" value={template.dateFontWeight} onChange={(event) => setTemplate((current) => ({ ...current, dateFontWeight: event.target.value as RosterTemplate["dateFontWeight"] }))}>
                        <option value="400">عادي</option><option value="700">عريض</option>
                      </select>
                    </label>
                  </div>
                </fieldset>
                <fieldset className="space-y-2">
                  <legend className="text-sm font-semibold">الأعمدة الظاهرة</legend>
                  <div className="flex flex-wrap gap-x-5 gap-y-2">
                    {(Object.keys(columnLabels) as ColumnKey[]).map((column) => (
                      <label key={column} className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={template.columns.includes(column)} onChange={() => setTemplate((current) => {
                        const columns = current.columns.includes(column) ? current.columns.filter((item) => item !== column) : [...current.columns, column];
                        return { ...current, columns: columns.length ? columns : current.columns };
                      })} />{columnLabels[column]}</label>
                    ))}
                  </div>
                </fieldset>
                {availablePositions.length > 0 && (
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-semibold">تصفية الاختصاصات في الوثيقة</legend>
                    <p className="text-xs text-muted-foreground">اترك الاختيارات فارغة لإظهار جميع الصفات.</p>
                    <div className="flex flex-wrap gap-x-5 gap-y-2">
                      {availablePositions.map((item) => {
                        const selected = template.visiblePositions.includes(item);
                        return <label key={item} className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={selected} onChange={() => setTemplate((current) => ({ ...current, visiblePositions: selected ? current.visiblePositions.filter((value) => value !== item) : [...current.visiblePositions, item] }))} />{item}</label>;
                      })}
                    </div>
                  </fieldset>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1.5 text-sm font-semibold">نص العلامة المائية<input className="input w-full" value={template.watermarkText} onChange={(event) => setTemplate((current) => ({ ...current, watermarkText: event.target.value }))} maxLength={100} /></label>
                  <label className="space-y-1.5 text-sm font-semibold">شفافية العلامة المائية<input type="number" min="0" max="30" className="input w-full" value={template.watermarkOpacity} onChange={(event) => setTemplate((current) => ({ ...current, watermarkOpacity: Math.max(0, Math.min(30, Number(event.target.value))) }))} /></label>
                </div>
                <label className="block space-y-1.5 text-sm font-semibold">مقياس العلامة المائية (%)<input type="number" min="40" max="180" className="input w-full" value={template.watermarkScale} onChange={(event) => setTemplate((current) => ({ ...current, watermarkScale: Math.max(40, Math.min(180, Number(event.target.value))) }))} /></label>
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

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3"><h3 className="font-bold">ملخص حسب الموظف</h3><span className="text-xs text-muted-foreground">أيام فريدة ضمن النطاق الحالي</span></div>
              {monthSummary.length === 0 ? (
                <p className="rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground">لا توجد مناوبات مسجلة في هذا النطاق.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full min-w-[520px] text-right text-sm">
                    <thead className="bg-muted/60"><tr><th className="p-3">الموظف</th><th className="p-3">الاختصاص</th><th className="p-3">الأيام</th></tr></thead>
                  <tbody>{monthSummary.map((row) => <tr key={`${row.name}-${row.specialty}`} className="border-t"><td className="p-3 font-medium">{row.name}</td><td className="p-3">{row.specialty}</td><td className="p-3 font-bold">{row.count}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="space-y-3 border-t pt-4">
              <div className="flex items-center gap-2"><FileText className="h-4 w-4 text-primary" /><h3 className="font-bold">الإصدارات المحفوظة</h3></div>
              {documents.length === 0 ? (
                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">لا توجد وثائق مصدرة لهذا الشهر والاختصاص.</p>
              ) : (
                <div className="space-y-2">
                  {documents.map((document) => (
                    <article key={document.id} className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="font-semibold"><bdi dir="ltr">{document.documentNumber}</bdi></p>
                        <p className="mt-1 text-xs text-muted-foreground">إصدار {formatIssuedAt(document.issuedAt)} · {document.specialty || "كل الاختصاصات"}</p>
                        <p className="mt-1 text-xs text-muted-foreground">لقطة محفوظة؛ إصدار الوثيقة لا يعني اعتمادها.</p>
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-2">
                        <Button type="button" size="sm" variant="outline" onClick={() => void previewIssuedDocument(document)}><Printer className="ml-1.5 h-4 w-4" />عرض / طباعة</Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => void downloadIssuedDocument(document)} disabled={downloadingId === document.id}><Download className="ml-1.5 h-4 w-4" />{downloadingId === document.id ? "جارٍ التنزيل…" : "تنزيل PDF"}</Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => void cancelIssuedDocument(document)} disabled={!cancellationReady || cancellingId === document.id}><XCircle className="ml-1.5 h-4 w-4" />{cancellingId === document.id ? "جارٍ الإلغاء…" : "إلغاء الإصدار"}</Button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
              {!cancellationReady && documents.length > 0 && (
                <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs">إلغاء الإصدارات يتطلب تطبيق ترحيل قاعدة البيانات 0053 على API.</p>
              )}
              {cancelledDocuments.length > 0 && (
                <details className="rounded-lg border p-3">
                  <summary className="cursor-pointer text-sm font-semibold">الإصدارات الملغاة ({cancelledDocuments.length})</summary>
                  <div className="mt-3 space-y-2">
                    {cancelledDocuments.map((document) => (
                      <article key={document.id} className="flex flex-col gap-2 rounded-lg border border-dashed p-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <p className="font-semibold"><bdi dir="ltr">{document.documentNumber}</bdi> <span className="text-xs text-destructive">ملغى</span></p>
                          <p className="mt-1 text-xs text-muted-foreground">إصدار {formatIssuedAt(document.issuedAt)} · أُلغي {document.cancelledAt ? formatIssuedAt(document.cancelledAt) : "—"}</p>
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-2">
                          <Button type="button" size="sm" variant="outline" onClick={() => void previewIssuedDocument(document)}><Printer className="ml-1.5 h-4 w-4" />عرض / طباعة</Button>
                          <Button type="button" size="sm" variant="outline" onClick={() => void downloadIssuedDocument(document)} disabled={downloadingId === document.id}><Download className="ml-1.5 h-4 w-4" />تنزيل PDF</Button>
                        </div>
                      </article>
                    ))}
                  </div>
                </details>
              )}
            </div>
          </CardContent>
        </Card>
      </main>
    </ManagerLayout>
  );
}
