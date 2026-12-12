import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ManagerLayout from "@/components/layout/ManagerLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getEmployees, getSettings } from "@/lib/storage";
import {
  getBackendCompanyLogoUrl,
  getBackendDailyRoster,
  getBackendEmployees,
  issueBackendDailyRosterDocument,
  saveBackendDailyRosterAssignment,
  saveBackendDailyRosterMonth,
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
  Edit3,
  FileCheck2,
  FileText,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Settings2,
  Users,
  X,
} from "lucide-react";
import type { Employee } from "@/types";

type ColumnKey = "name" | "position" | "phone" | "notes";
type RosterTemplate = {
  title: string;
  columns: ColumnKey[];
  headerRight: string;
  headerLeft: string;
  recipient: string;
  signerName: string;
  signerTitle: string;
  dailyPages: boolean;
  watermark: boolean;
  watermarkText: string;
  watermarkOpacity: number;
  watermarkScale: number;
  showLogo: boolean;
  showWatermarkText: boolean;
  visiblePositions: string[];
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
  position: "الصفة / الاختصاص",
  phone: "رقم الهاتف",
  notes: "ملاحظات",
};
const defaultTemplate: RosterTemplate = {
  title: "جدول المناوبات اليومية",
  columns: ["name", "position", "phone", "notes"],
  headerRight: "",
  headerLeft: "",
  recipient: "",
  signerName: "",
  signerTitle: "",
  dailyPages: true,
  watermark: true,
  watermarkText: "وزارة الداخلية",
  watermarkOpacity: 12,
  watermarkScale: 100,
  showLogo: true,
  showWatermarkText: true,
  visiblePositions: [],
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
    columns: validColumns.length ? validColumns : defaultTemplate.columns,
    headerRight: typeof config.headerRight === "string" ? config.headerRight : defaultTemplate.headerRight,
    headerLeft: typeof config.headerLeft === "string" ? config.headerLeft : defaultTemplate.headerLeft,
    recipient: typeof config.recipient === "string" ? config.recipient : defaultTemplate.recipient,
    signerName: typeof config.signerName === "string" ? config.signerName : defaultTemplate.signerName,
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
  const [documentsReady, setDocumentsReady] = useState(true);
  const [template, setTemplate] = useState<RosterTemplate>(defaultTemplate);
  const [monthlyEmployeeIds, setMonthlyEmployeeIds] = useState<string[]>([]);
  const [selectedEmployee, setSelectedEmployee] = useState("");
  const [assignmentSpecialty, setAssignmentSpecialty] = useState("");
  const [position, setPosition] = useState("");
  const [notes, setNotes] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingMonth, setSavingMonth] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const loadSequence = useRef(0);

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
  const selectedEmployeeSet = useMemo(() => new Set(monthlyEmployeeIds), [monthlyEmployeeIds]);
  const monthDateKeys = useMemo(() => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return [];
    const [year, monthNumber] = month.split("-").map(Number);
    const count = new Date(year, monthNumber, 0).getDate();
    return Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
  }, [month]);
  const calculatedAssignments = useMemo(() => {
    if (!selectedSpecialties.length || !monthDateKeys.length) return [];
    const savedByKey = new Map(assignments.map((assignment) => [
      `${assignment.rosterDate}|${assignment.specialty}|${assignment.employeeId}`,
      assignment,
    ]));
    const selectedEmployees = employeesForSpecialties
      .filter((employee) => selectedEmployeeSet.has(String(employee.id)))
      .sort((left, right) => String(left.name || "").localeCompare(String(right.name || ""), "ar"));
    const rows: DailyRosterAssignment[] = [];
    const nextSortOrderByGroup = new Map<string, number>();
    for (const rosterDate of monthDateKeys) {
      for (const employee of selectedEmployees) {
        if (!isEmployeeScheduledOnDate(employee, rosterDate, getSystemTimeZone())) continue;
        const employeeSpecialties = selectedSpecialties.filter((item) =>
          Array.isArray(employee.specialties) && employee.specialties.map(String).includes(item),
        );
        for (const rowSpecialty of employeeSpecialties) {
          const key = `${rosterDate}|${rowSpecialty}|${String(employee.id)}`;
          const saved = savedByKey.get(key);
          const groupKey = `${rosterDate}|${rowSpecialty}`;
          const sortOrder = saved?.sortOrder ?? nextSortOrderByGroup.get(groupKey) ?? 0;
          rows.push({
            id: saved?.id || "",
            rosterDate,
            specialty: rowSpecialty,
            employeeId: String(employee.id),
            employeeName: employee.name,
            jobNumber: employee.jobNumber,
            position: saved?.position || rowSpecialty,
            phone: String(employee.phone || ""),
            notes: saved?.notes || "",
            sortOrder,
          });
          nextSortOrderByGroup.set(groupKey, Math.max(nextSortOrderByGroup.get(groupKey) ?? 0, sortOrder + 1));
        }
      }
    }
    return rows.sort((left, right) => left.rosterDate.localeCompare(right.rosterDate)
      || left.specialty.localeCompare(right.specialty, "ar")
      || left.sortOrder - right.sortOrder
      || String(left.employeeName || "").localeCompare(String(right.employeeName || ""), "ar"));
  }, [assignments, employeesForSpecialties, monthDateKeys, selectedEmployeeSet, selectedSpecialties]);
  const dayAssignments = useMemo(
    () => calculatedAssignments.filter((assignment) => assignment.rosterDate === date),
    [calculatedAssignments, date],
  );
  const scheduledEmployees = useMemo(
    () => date ? employeesForSpecialties.filter((employee) => isEmployeeScheduledOnDate(employee, date, getSystemTimeZone())) : [],
    [date, employeesForSpecialties],
  );
  const scheduledIds = useMemo(
    () => new Set(scheduledEmployees.map((employee) => String(employee.id))),
    [scheduledEmployees],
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
      .map((assignment) => String(assignment.position || assignment.specialty || "").trim())
      .concat(employeesForSpecialties.flatMap((employee) => Array.isArray(employee.specialties) ? employee.specialties.map(String) : []))
      .filter(Boolean))).sort((left, right) => left.localeCompare(right, "ar")),
    [calculatedAssignments, employeesForSpecialties],
  );
  const visibleAssignments = useMemo(
    () => calculatedAssignments.filter((assignment) => !template.visiblePositions.length
      || template.visiblePositions.includes(String(assignment.position || assignment.specialty || ""))),
    [calculatedAssignments, template.visiblePositions],
  );
  const monthSummary = useMemo(() => {
    const summary = new Map<string, { name: string; position: string; specialty: string; days: Set<string> }>();
    visibleAssignments.forEach((assignment) => {
      const rowPosition = String(assignment.position || assignment.specialty || "مناوب");
      const key = `${assignment.employeeId}:${assignment.specialty}:${rowPosition}`;
      const row = summary.get(key) || {
        name: assignment.employeeName || "اسم غير متاح",
        position: rowPosition,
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
  const unsavedAssignmentCount = assignmentsForDocument.filter((assignment) => !assignment.id).length;

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    setError("");
    try {
      const result = await getBackendDailyRoster(month);
      if (sequence !== loadSequence.current) return;
      setAssignments(result.assignments || []);
      setDocuments(result.documents || []);
      setDocumentsReady(result.documentsReady !== false);
      const templateKey = selectedSpecialties.length === 1 ? selectedSpecialties[0] : "__default__";
      const savedTemplate = result.templates?.find((item) => item.specialty === templateKey)?.configJson
        || result.templates?.find((item) => item.specialty === "__default__")?.configJson;
      if (savedTemplate) {
        try {
          setTemplate(normalizeTemplate(JSON.parse(savedTemplate)));
        } catch {
          setTemplate(defaultTemplate);
        }
      }
    } catch (cause) {
      if (sequence !== loadSequence.current) return;
      setAssignments([]);
      setDocuments([]);
      setError(cause instanceof Error ? cause.message : "تعذر تحميل المناوبات.");
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [month, selectedSpecialties]);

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

  useEffect(() => {
    if (editingId) return;
    setMonthlyEmployeeIds(employeesForSpecialties.map((employee) => String(employee.id)));
    setSelectedEmployee((current) => employeesForSpecialties.some((employee) => String(employee.id) === current) ? current : "");
    setAssignmentSpecialty((current) => selectedSpecialties.includes(current) ? current : selectedSpecialties[0] || "");
    setPosition(selectedSpecialties[0] || "");
    setNotes("");
  }, [selectedSpecialties, employeesForSpecialties, editingId]);

  const clearEditor = () => {
    setEditingId(null);
    setSelectedEmployee("");
    setAssignmentSpecialty(selectedSpecialties[0] || "");
    setPosition(selectedSpecialties[0] || "");
    setNotes("");
  };

  const startEdit = (assignment: DailyRosterAssignment) => {
    setDate(assignment.rosterDate);
    setEditingId(assignment.id || null);
    setSelectedEmployee(assignment.employeeId);
    setAssignmentSpecialty(assignment.specialty);
    setPosition(assignment.position || assignment.specialty);
    setNotes(assignment.notes || "");
    setNotice("");
    setError("");
  };

  const saveAssignment = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!date || !selectedSpecialties.length || !assignmentSpecialty || !selectedEmployee) {
      setError("اختر التاريخ والاختصاص والموظف أولاً.");
      return;
    }
    if (!date.startsWith(`${month}-`)) {
      setError("يجب أن يقع تاريخ المناوبة ضمن الشهر المحدد.");
      return;
    }
    const employee = employeeById.get(selectedEmployee);
    if (!employee || !selectedEmployeeSet.has(selectedEmployee)
      || !selectedSpecialtySet.has(assignmentSpecialty)
      || !Array.isArray(employee.specialties)
      || !employee.specialties.map(String).includes(assignmentSpecialty)) {
      setError("لا يمكن حفظ موظف خارج الموظفين المحددين أو خارج الاختصاصات المختارة.");
      return;
    }
    if (!isEmployeeScheduledOnDate(employee, date, getSystemTimeZone())) {
      setError("لا يمكن حفظ تكليف لموظف لا يشمله الدوام في هذا التاريخ.");
      return;
    }
    const duplicate = assignments.find((item) => item.id !== editingId
      && item.rosterDate === date && item.specialty === assignmentSpecialty
      && item.employeeId === selectedEmployee);
    if (duplicate) {
      setError("هذا الموظف مسجل بالفعل في هذا اليوم والاختصاص.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await saveBackendDailyRosterAssignment({
        id: editingId || undefined,
        rosterDate: date,
        specialty: assignmentSpecialty,
        employeeId: selectedEmployee,
        position: position.trim() || assignmentSpecialty,
        notes: notes.trim(),
        sortOrder: editingId
          ? assignments.find((item) => item.id === editingId)?.sortOrder || 0
          : dayAssignments.length,
      });
      setNotice(editingId ? "حُفظ تعديل المناوبة." : "أُضيفت المناوبة إلى السجل.");
      clearEditor();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر حفظ المناوبة.");
    } finally {
      setSaving(false);
    }
  };

  const generateMonthlyRoster = async () => {
    if (!month || !selectedSpecialties.length || !monthlyEmployeeIds.length) {
      setError("اختر الشهر واختصاصاً واحداً على الأقل وموظفاً واحداً على الأقل.");
      return;
    }
    setSavingMonth(true);
    setError("");
    setNotice("");
    try {
      const selected = employeesForSpecialties
        .filter((employee) => selectedEmployeeSet.has(String(employee.id)))
        .sort((left, right) => String(left.name || "").localeCompare(String(right.name || ""), "ar"));
      const generated: Array<{
        rosterDate: string;
        specialty: string;
        employeeId: string;
        position: string;
        notes: string;
        sortOrder: number;
      }> = [];
      const existingByKey = new Map(assignments.map((assignment) => [
        `${assignment.rosterDate}|${assignment.specialty}|${assignment.employeeId}`,
        assignment,
      ]));
      for (const rosterDate of monthDateKeys) {
        const orderBySpecialty = new Map<string, number>();
        for (const employee of selected) {
          if (!isEmployeeScheduledOnDate(employee, rosterDate, getSystemTimeZone())) continue;
          for (const rowSpecialty of selectedSpecialties.filter((item) =>
            Array.isArray(employee.specialties) && employee.specialties.map(String).includes(item),
          )) {
            const key = `${rosterDate}|${rowSpecialty}|${String(employee.id)}`;
            const existing = existingByKey.get(key);
            const sortOrder = existing?.sortOrder ?? orderBySpecialty.get(rowSpecialty) ?? 0;
            generated.push({
              rosterDate,
              specialty: rowSpecialty,
              employeeId: String(employee.id),
              position: existing?.position || rowSpecialty,
              notes: existing?.notes || "",
              sortOrder,
            });
            orderBySpecialty.set(rowSpecialty, sortOrder + 1);
          }
        }
      }
      const saved = await saveBackendDailyRosterMonth({ month, specialties: selectedSpecialties, assignments: generated });
      setNotice(`حُسب ${monthDateKeys.length} يوماً وفق دوام الموظفين المحددين، وسُجل ${saved.count} تكليفاً. لم تُحذف السجلات القديمة.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر حساب المناوبات الشهرية.");
    } finally {
      setSavingMonth(false);
    }
  };

  const saveDocumentTemplate = async () => {
    setSavingTemplate(true);
    setError("");
    setNotice("");
    try {
      const templateSpecialty = selectedSpecialties.length === 1 ? selectedSpecialties[0] : "";
      await saveBackendDailyRosterAssignment({ specialty: templateSpecialty, template: { ...template, dailyPages: true } });
      setNotice(selectedSpecialties.length === 1 ? "حُفظ قالب الوثيقة لهذا الاختصاص." : "حُفظ القالب العام للوثيقة.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر حفظ إعدادات الوثيقة.");
    } finally {
      setSavingTemplate(false);
    }
  };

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
    if (unsavedAssignmentCount > 0) {
      setError("احسب واحفظ المناوبات الشهرية أولاً؛ لا يمكن إصدار صفوف لم تُحفظ بعد.");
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
        assignments: assignmentsForDocument.map(({ rosterDate, specialty: rowSpecialty, employeeId, position: rowPosition, notes: rowNotes, sortOrder }) => ({
          rosterDate, specialty: rowSpecialty, employeeId, position: rowPosition, notes: rowNotes, sortOrder,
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
                      <input type="checkbox" className="h-4 w-4 accent-primary" checked={checked} onChange={() => setSelectedSpecialties((current) => checked ? current.filter((value) => value !== item) : [...current, item])} />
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
              <CardTitle className="flex items-center gap-2"><Users className="h-5 w-5 text-primary" />الحساب الشهري حسب أيام الدوام</CardTitle>
              <CardDescription>
              تُحدد الأسماء مرة واحدة من اتحاد الموظفين المرتبطين بالاختصاصات المختارة. يظهر كل اسم في أيام دوامه الفعلية فقط، ولا يختار النظام موظفاً بالتناوب.
              </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!selectedSpecialties.length ? (
              <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">اختر اختصاصاً واحداً أو أكثر لعرض الموظفين المرتبطين بها.</p>
            ) : employeesForSpecialties.length === 0 ? (
              <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">لا يوجد موظفون مرتبطون بالاختصاصات المحددة في بيانات الموظفين.</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setMonthlyEmployeeIds(employeesForSpecialties.map((employee) => String(employee.id)))}>تحديد الكل</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setMonthlyEmployeeIds([])}>إلغاء التحديد</Button>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {employeesForSpecialties.map((employee) => {
                    const id = String(employee.id);
                    const checked = monthlyEmployeeIds.includes(id);
                    const works = scheduledIds.has(id);
                    return (
                      <label key={id} className={`flex min-w-0 items-start gap-3 rounded-xl border p-3 transition-colors ${checked ? "border-primary/50 bg-primary/5" : "bg-card"}`}>
                        <input
                          type="checkbox"
                          className="mt-1 h-4 w-4 accent-primary"
                          checked={checked}
                          onChange={() => setMonthlyEmployeeIds((current) => checked ? current.filter((item) => item !== id) : [...current, id])}
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold">{employee.name}</span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">{employee.jobNumber ? `الرقم الوظيفي ${employee.jobNumber}` : "لا يوجد رقم وظيفي"}</span>
                          <span className={`mt-1 block text-xs ${works ? "text-primary" : "text-muted-foreground"}`}>{works ? "لديه دوام في التاريخ المحدد" : "لا يشمله الدوام في هذا التاريخ"}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                <div className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="text-sm">
                    <span className="font-bold">{monthlyEmployeeIds.length}</span> موظف محدد
                    <span className="mx-2 text-muted-foreground">·</span>
                    <span>{scheduledEmployees.filter((employee) => selectedEmployeeSet.has(String(employee.id))).length} موظفاً محدداً لديهم دوام في التاريخ المختار</span>
                  </div>
                  <Button onClick={() => void generateMonthlyRoster()} disabled={savingMonth || loading || !selectedSpecialties.length || !monthlyEmployeeIds.length}>
                    <CalendarDays className="ml-2 h-4 w-4" />
                    {savingMonth ? "جارٍ حساب الشهر وحفظه…" : "احسب واحفظ الشهر"}
                  </Button>
                </div>
                <p className="text-xs leading-6 text-muted-foreground">
                  الحفظ يضيف الصفوف المحسوبة أو يحدّث الصف المطابق، ولا يحذف السجلات القديمة. السجل المحفوظ الذي لا يطابق الاختيارات أو الدوام الفعلي يبقى محفوظاً لكنه لا يظهر في اليوم أو الوثيقة الحالية.
                </p>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2"><Clock3 className="h-5 w-5 text-primary" />تكليفات {formatDay(date)}</CardTitle>
                <CardDescription>تظهر بيانات الموظف والصفة والهاتف والملاحظات. لا يسجل جدول التكليف الحالي وقت بداية أو نهاية المناوبة، ولا حالة اعتماد.</CardDescription>
              </div>
              <span className="inline-flex w-fit items-center rounded-full border px-3 py-1 text-xs font-semibold text-muted-foreground">{dayAssignments.length} تكليف</span>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {hiddenLegacyAssignmentCount > 0 && (
              <div role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                توجد {hiddenLegacyAssignmentCount} سجلات قديمة خارج اختيار الموظفين أو الاختصاصات أو الدوام الفعلي الحالي. بقيت محفوظة ولم تُحذف، لكنها مستبعدة من قائمة اليوم والوثيقة الحالية.
              </div>
            )}
            {loading ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed p-8 text-sm text-muted-foreground"><RefreshCw className="h-4 w-4 animate-spin" />جارٍ تحميل المناوبات…</div>
            ) : dayAssignments.length === 0 ? (
              <div className="rounded-xl border border-dashed p-8 text-center">
                <CalendarDays className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
                <p className="font-semibold">لا يوجد موظفون محددون يشملهم الدوام في هذا التاريخ.</p>
                <p className="mt-1 text-sm text-muted-foreground">ستظل صفحة هذا اليوم موجودة في وثيقة الشهر حتى إن كانت خالية.</p>
              </div>
            ) : (
              dayAssignments.map((assignment) => (
                <article key={assignment.id || `${assignment.rosterDate}:${assignment.specialty}:${assignment.employeeId}`} className="grid gap-3 rounded-xl border bg-card p-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] md:items-center">
                  <div className="min-w-0">
                    <p className="truncate font-bold">{assignment.employeeName || "اسم غير متاح"}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{assignment.position && assignment.position !== assignment.specialty ? `${assignment.position} · ${assignment.specialty}` : assignment.specialty}{assignment.jobNumber ? ` · ${assignment.jobNumber}` : ""}</p>
                  </div>
                  <div className="min-w-0 text-sm text-muted-foreground">
                    <p className="truncate">{assignment.phone || "لا يوجد رقم هاتف"}</p>
                    {assignment.notes && <p className="mt-1 break-words">{assignment.notes}</p>}
                  </div>
                  <div className="flex items-center gap-2 md:justify-end">
                    <span className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground">الاعتماد غير مسجل في النظام</span>
                    <Button type="button" variant="outline" size="sm" onClick={() => startEdit(assignment)}>
                      <Edit3 className="ml-1.5 h-4 w-4" />تعديل
                    </Button>
                  </div>
                </article>
              ))
            )}

            <form onSubmit={(event) => void saveAssignment(event)} className="space-y-3 rounded-xl border border-primary/25 bg-primary/[0.025] p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold">{editingId ? "تعديل تكليف" : "إضافة تكليف يدوي"}</h3>
                  <p className="mt-1 text-xs text-muted-foreground">لا يمكن الحفظ إلا لموظف محدد يرتبط بالاختصاص المختار ويكون يومه مشمولاً في جدول الدوام.</p>
                </div>
                {editingId && <Button type="button" variant="ghost" size="sm" onClick={clearEditor}><X className="ml-1 h-4 w-4" />إلغاء التعديل</Button>}
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <label className="space-y-1.5 text-sm font-semibold">
                  الموظف
                  <select className="input w-full" value={selectedEmployee} onChange={(event) => {
                    const nextId = event.target.value;
                    setSelectedEmployee(nextId);
                    const employee = employeeById.get(nextId);
                    const eligibleSpecialty = selectedSpecialties.find((item) => Array.isArray(employee?.specialties) && employee.specialties.map(String).includes(item));
                    if (eligibleSpecialty) setAssignmentSpecialty(eligibleSpecialty);
                  }} required disabled={!selectedSpecialties.length || !monthlyEmployeeIds.length}>
                    <option value="">اختر الموظف</option>
                    {employeesForSpecialties.filter((employee) => monthlyEmployeeIds.includes(String(employee.id)) && isEmployeeScheduledOnDate(employee, date, getSystemTimeZone())).map((employee) => {
                      const employeeId = String(employee.id);
                      return <option key={employeeId} value={employeeId}>{employee.name} · لديه دوام في التاريخ المحدد</option>;
                    })}
                  </select>
                </label>
                <label className="space-y-1.5 text-sm font-semibold">اختصاص الصف
                  <select className="input w-full" value={assignmentSpecialty} onChange={(event) => setAssignmentSpecialty(event.target.value)} required disabled={!!editingId || !selectedSpecialties.length}>
                    {selectedSpecialties.filter((item) => {
                      const employee = employeeById.get(selectedEmployee);
                      return !selectedEmployee || (Array.isArray(employee?.specialties) && employee.specialties.map(String).includes(item));
                    }).map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </label>
                <label className="space-y-1.5 text-sm font-semibold">الصفة<input className="input w-full" value={position} onChange={(event) => setPosition(event.target.value)} maxLength={120} /></label>
                <label className="space-y-1.5 text-sm font-semibold">ملاحظات<input className="input w-full" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={1000} placeholder="اختياري" /></label>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button type="submit" disabled={saving || loading || !selectedSpecialties.length || !selectedEmployee || !isEmployeeScheduledOnDate(employeeById.get(selectedEmployee), date, getSystemTimeZone())}>
                  {editingId ? <Save className="ml-2 h-4 w-4" /> : <Plus className="ml-2 h-4 w-4" />}
                  {saving ? "جارٍ الحفظ…" : editingId ? "حفظ التعديل" : "إضافة إلى هذا اليوم"}
                </Button>
              </div>
            </form>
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
              <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">التكليفات المحسوبة وفق الدوام</p><p className="mt-1 text-2xl font-bold">{assignmentsForDocument.length}</p></div>
              <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">الموظفون المشمولون</p><p className="mt-1 text-2xl font-bold">{new Set(assignmentsForDocument.map((item) => item.employeeId)).size}</p></div>
              <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">الاعتماد ووقت المناوبة</p><p className="mt-1 text-sm font-semibold">غير مسجلين في Hadir</p></div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => void previewDocument()} disabled={!selectedSpecialties.length || !monthDateKeys.length}>
                <Printer className="ml-2 h-4 w-4" />معاينة وطباعة
              </Button>
              <Button type="button" onClick={() => void issueDocument()} disabled={issuing || loading || !selectedSpecialties.length || !monthDateKeys.length || !documentsReady || unsavedAssignmentCount > 0}>
                <FileCheck2 className="ml-2 h-4 w-4" />
                {issuing ? "جارٍ إصدار النسخة…" : "إصدار الوثيقة وتنزيل PDF"}
              </Button>
            </div>
            {!documentsReady && (
              <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">إصدار الوثائق غير مفعّل على قاعدة البيانات الحالية لأن ترحيل 0052 لم يُطبّق. لم يُنفذ ترحيل بعيد ضمن هذه المهمة.</p>
            )}
            {unsavedAssignmentCount > 0 && (
              <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">هناك {unsavedAssignmentCount} تكليفات محسوبة غير محفوظة. احفظ حساب الشهر قبل إصدار وثيقته.</p>
            )}

            <details className="rounded-xl border p-4">
              <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold"><Settings2 className="h-4 w-4" />إعدادات مظهر الوثيقة</summary>
              <div className="mt-4 space-y-4">
                <label className="block space-y-1.5 text-sm font-semibold">عنوان الوثيقة<input className="input w-full" value={template.title} maxLength={160} onChange={(event) => setTemplate((current) => ({ ...current, title: event.target.value }))} /></label>
                <label className="block space-y-1.5 text-sm font-semibold">الجهة المخاطبة<input className="input w-full" value={template.recipient} onChange={(event) => setTemplate((current) => ({ ...current, recipient: event.target.value }))} maxLength={300} placeholder="مثال: إلى السيد/ة …" /></label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1.5 text-sm font-semibold">الترويسة العربية<textarea className="input min-h-20 w-full" value={template.headerRight} onChange={(event) => setTemplate((current) => ({ ...current, headerRight: event.target.value }))} maxLength={500} placeholder="اختياري؛ يستخدم اسم الجهة من الإعدادات عند تركه فارغاً" /></label>
                  <label className="space-y-1.5 text-sm font-semibold">الترويسة الإنجليزية<textarea className="input min-h-20 w-full" dir="ltr" value={template.headerLeft} onChange={(event) => setTemplate((current) => ({ ...current, headerLeft: event.target.value }))} maxLength={500} placeholder="اختياري" /></label>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1.5 text-sm font-semibold">اسم الموقّع المقترح<input className="input w-full" value={template.signerName} onChange={(event) => setTemplate((current) => ({ ...current, signerName: event.target.value }))} maxLength={160} /></label>
                  <label className="space-y-1.5 text-sm font-semibold">صفة الموقّع المقترحة<input className="input w-full" value={template.signerTitle} onChange={(event) => setTemplate((current) => ({ ...current, signerTitle: event.target.value }))} maxLength={160} /></label>
                </div>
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
                    <legend className="text-sm font-semibold">تصفية الصفات في الوثيقة</legend>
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
                <div className="flex justify-end border-t pt-3">
                  <Button type="button" variant="outline" onClick={() => void saveDocumentTemplate()} disabled={savingTemplate || !selectedSpecialties.length}>
                    <Save className="ml-2 h-4 w-4" />{savingTemplate ? "جارٍ حفظ الإعدادات…" : "حفظ إعدادات الوثيقة"}
                  </Button>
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
                    <thead className="bg-muted/60"><tr><th className="p-3">الموظف</th><th className="p-3">الصفة</th><th className="p-3">الأيام</th></tr></thead>
                  <tbody>{monthSummary.map((row) => <tr key={`${row.name}-${row.specialty}-${row.position}`} className="border-t"><td className="p-3 font-medium">{row.name}</td><td className="p-3">{row.position && row.position !== row.specialty ? `${row.position} · ${row.specialty}` : row.specialty}</td><td className="p-3 font-bold">{row.count}</td></tr>)}</tbody>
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
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </main>
    </ManagerLayout>
  );
}
