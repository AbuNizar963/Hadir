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
import { getEmployeeWorkPeriod } from "@/lib/schedule";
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
  watermarkText: "",
  watermarkOpacity: 5,
  watermarkScale: 100,
  showLogo: true,
  showWatermarkText: false,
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
  const [specialty, setSpecialty] = useState("");
  const [employees, setEmployees] = useState<Employee[]>(getEmployees());
  const [assignments, setAssignments] = useState<DailyRosterAssignment[]>([]);
  const [documents, setDocuments] = useState<DailyRosterIssuedDocument[]>([]);
  const [documentsReady, setDocumentsReady] = useState(true);
  const [template, setTemplate] = useState<RosterTemplate>(defaultTemplate);
  const [monthlyEmployeeIds, setMonthlyEmployeeIds] = useState<string[]>([]);
  const [selectedEmployee, setSelectedEmployee] = useState("");
  const [position, setPosition] = useState("");
  const [phone, setPhone] = useState("");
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
  const employeesForSpecialty = useMemo(
    () => specialty
      ? employees.filter((employee) => Array.isArray(employee.specialties)
          && employee.specialties.map(String).includes(specialty))
      : [],
    [employees, specialty],
  );
  const dayAssignments = useMemo(
    () => assignments.filter((assignment) => assignment.rosterDate === date
      && (!specialty || assignment.specialty === specialty)),
    [assignments, date, specialty],
  );
  const scheduledEmployees = useMemo(() => {
    if (!date) return [];
    const workDate = new Date(`${date}T12:00:00`);
    return employeesForSpecialty.filter((employee) => getEmployeeWorkPeriod(employee, workDate).isWorkDay);
  }, [date, employeesForSpecialty]);
  const scheduledIds = useMemo(
    () => new Set(scheduledEmployees.map((employee) => String(employee.id))),
    [scheduledEmployees],
  );
  const availablePositions = useMemo(
    () => Array.from(new Set(assignments
      .filter((assignment) => !specialty || assignment.specialty === specialty)
      .map((assignment) => String(assignment.position || assignment.specialty || "").trim())
      .concat(employeesForSpecialty.flatMap((employee) => Array.isArray(employee.specialties) ? employee.specialties.map(String) : []))
      .filter(Boolean))).sort((left, right) => left.localeCompare(right, "ar")),
    [assignments, employeesForSpecialty, specialty],
  );
  const visibleAssignments = useMemo(
    () => assignments.filter((assignment) => !template.visiblePositions.length
      || template.visiblePositions.includes(String(assignment.position || assignment.specialty || ""))),
    [assignments, template.visiblePositions],
  );
  const monthSummary = useMemo(() => {
    const summary = new Map<string, { name: string; position: string; days: Set<string> }>();
    visibleAssignments.forEach((assignment) => {
      const rowPosition = String(assignment.position || assignment.specialty || "مناوب");
      const key = `${assignment.employeeId}:${rowPosition}`;
      const row = summary.get(key) || {
        name: assignment.employeeName || "اسم غير متاح",
        position: rowPosition,
        days: new Set<string>(),
      };
      row.days.add(assignment.rosterDate);
      summary.set(key, row);
    });
    return Array.from(summary.values())
      .map((row) => ({ ...row, count: row.days.size }))
      .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name, "ar"));
  }, [visibleAssignments]);
  const assignmentsForDocument = useMemo(
    () => visibleAssignments.filter((assignment) => assignment.rosterDate.startsWith(`${month}-`)
      && (!specialty || assignment.specialty === specialty)),
    [visibleAssignments, month, specialty],
  );

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    setError("");
    try {
      const result = await getBackendDailyRoster(month, specialty);
      if (sequence !== loadSequence.current) return;
      setAssignments(result.assignments || []);
      setDocuments(result.documents || []);
      setDocumentsReady(result.documentsReady !== false);
      const savedTemplate = result.templates?.[0]?.configJson;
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
  }, [month, specialty]);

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
    setMonthlyEmployeeIds(employeesForSpecialty.map((employee) => String(employee.id)));
    setSelectedEmployee((current) => employeesForSpecialty.some((employee) => String(employee.id) === current) ? current : "");
    setPosition(specialty);
    setPhone("");
    setNotes("");
  }, [specialty, employeesForSpecialty, editingId]);

  useEffect(() => {
    const employee = employees.find((candidate) => String(candidate.id) === selectedEmployee);
    if (employee && !editingId) setPhone(String(employee.phone || ""));
  }, [selectedEmployee, employees, editingId]);

  const clearEditor = () => {
    setEditingId(null);
    setSelectedEmployee("");
    setPosition(specialty);
    setPhone("");
    setNotes("");
  };

  const startEdit = (assignment: DailyRosterAssignment) => {
    setSpecialty(assignment.specialty);
    setDate(assignment.rosterDate);
    setEditingId(assignment.id);
    setSelectedEmployee(assignment.employeeId);
    setPosition(assignment.position || assignment.specialty);
    setPhone(assignment.phone || "");
    setNotes(assignment.notes || "");
    setNotice("");
    setError("");
  };

  const saveAssignment = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!date || !specialty || !selectedEmployee) {
      setError("اختر التاريخ والاختصاص والموظف أولاً.");
      return;
    }
    if (!date.startsWith(`${month}-`)) {
      setError("يجب أن يقع تاريخ المناوبة ضمن الشهر المحدد.");
      return;
    }
    const duplicate = assignments.find((item) => item.id !== editingId
      && item.rosterDate === date && item.specialty === specialty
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
        specialty,
        employeeId: selectedEmployee,
        position: position.trim() || specialty,
        phone: phone.trim(),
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
    if (!month || !specialty || !monthlyEmployeeIds.length) {
      setError("اختر الشهر والاختصاص وموظفاً واحداً على الأقل.");
      return;
    }
    setSavingMonth(true);
    setError("");
    setNotice("");
    try {
      const [yearText, monthText] = month.split("-");
      const year = Number(yearText);
      const monthNumber = Number(monthText);
      const daysInMonth = new Date(year, monthNumber, 0).getDate();
      const selected = employeesForSpecialty.filter((employee) => monthlyEmployeeIds.includes(String(employee.id)));
      const generated: Array<{
        rosterDate: string;
        employeeId: string;
        position: string;
        phone: string;
        notes: string;
        sortOrder: number;
      }> = [];
      for (let day = 1; day <= daysInMonth; day += 1) {
        const rosterDate = `${year}-${String(monthNumber).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        const workDate = new Date(`${rosterDate}T12:00:00`);
        selected.filter((employee) => getEmployeeWorkPeriod(employee, workDate).isWorkDay)
          .forEach((employee, index) => generated.push({
            rosterDate,
            employeeId: String(employee.id),
            position: specialty,
            phone: String(employee.phone || ""),
            notes: "",
            sortOrder: index,
          }));
      }
      const saved = await saveBackendDailyRosterMonth({ month, specialty, assignments: generated });
      setNotice(`حُسب الشهر وفق أيام دوام الموظفين المحددين، وسُجل ${saved.count} تكليفاً.`);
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
      await saveBackendDailyRosterAssignment({ specialty, template: { ...template } });
      setNotice("حُفظت إعدادات الوثيقة لهذا الاختصاص.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر حفظ إعدادات الوثيقة.");
    } finally {
      setSavingTemplate(false);
    }
  };

  const buildPreviewContent = (): DailyRosterDocumentContent => ({
    month,
    specialty,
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
    if (!specialty || !assignmentsForDocument.length) {
      setError("اختر اختصاصاً وتأكد من وجود مناوبات مسجلة قبل إصدار الوثيقة.");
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
        specialty,
        template: { ...template },
        branding: getBranding(),
      });
      setNotice(`أُصدرت الوثيقة ${issued.document.documentNumber}. الإصدار لا يسجل اعتماداً إدارياً.`);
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
              حدد الشهر والاختصاص واليوم. يعرض النظام الموظفين المرتبطين بالاختصاص، ويحسب دوامهم من جداول العمل المسجلة.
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
                  setMonth(nextMonth);
                  setDate(`${nextMonth}-01`);
                }}
              />
            </label>
            <label className="space-y-1.5 text-sm font-semibold">
              الاختصاص
              <select className="input w-full" value={specialty} onChange={(event) => setSpecialty(event.target.value)}>
                <option value="">كل الاختصاصات</option>
                {specialties.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <label className="space-y-1.5 text-sm font-semibold">
              اليوم
              <input
                type="date"
                className="input w-full"
                value={date}
                min={`${month}-01`}
                max={`${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()).padStart(2, "0")}`}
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
              اختر الموظفين الذين يدخلون في الحساب. يُسجل كل موظف محدد في الأيام التي يكون فيها يوم عمل بحسب جدول دوامه، ولا يختار النظام موظفاً واحداً بالتناوب.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!specialty ? (
              <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">اختر اختصاصاً لعرض الموظفين المرتبطين به.</p>
            ) : employeesForSpecialty.length === 0 ? (
              <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">لا يوجد موظفون مرتبطون بهذا الاختصاص في بيانات الموظفين.</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setMonthlyEmployeeIds(employeesForSpecialty.map((employee) => String(employee.id)))}>تحديد الكل</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setMonthlyEmployeeIds([])}>إلغاء التحديد</Button>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {employeesForSpecialty.map((employee) => {
                    const id = String(employee.id);
                    const checked = monthlyEmployeeIds.includes(id);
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
                        </span>
                      </label>
                    );
                  })}
                </div>
                <div className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="text-sm">
                    <span className="font-bold">{monthlyEmployeeIds.length}</span> موظف محدد
                    <span className="mx-2 text-muted-foreground">·</span>
                    <span>{scheduledEmployees.length} موظفاً لديهم يوم عمل في التاريخ المختار</span>
                  </div>
                  <Button onClick={() => void generateMonthlyRoster()} disabled={savingMonth || loading || !monthlyEmployeeIds.length}>
                    <CalendarDays className="ml-2 h-4 w-4" />
                    {savingMonth ? "جارٍ حساب الشهر وحفظه…" : "احسب واحفظ الشهر"}
                  </Button>
                </div>
                <p className="text-xs leading-6 text-muted-foreground">
                  الحفظ يضيف السجلات أو يحدّث سجل الموظف واليوم المطابق. لا يحذف السجلات السابقة التي لا تنتج عن الحساب الحالي؛ راجع قائمة الأيام بعد الحفظ.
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
            {loading ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed p-8 text-sm text-muted-foreground"><RefreshCw className="h-4 w-4 animate-spin" />جارٍ تحميل المناوبات…</div>
            ) : dayAssignments.length === 0 ? (
              <div className="rounded-xl border border-dashed p-8 text-center">
                <CalendarDays className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
                <p className="font-semibold">لا توجد تكليفات مسجلة لهذا اليوم.</p>
                <p className="mt-1 text-sm text-muted-foreground">أضف تكليفاً يدوياً أو احسب الشهر وفق أيام دوام الموظفين.</p>
              </div>
            ) : (
              dayAssignments.map((assignment) => (
                <article key={assignment.id} className="grid gap-3 rounded-xl border bg-card p-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] md:items-center">
                  <div className="min-w-0">
                    <p className="truncate font-bold">{assignment.employeeName || "اسم غير متاح"}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{assignment.position || assignment.specialty}{assignment.jobNumber ? ` · ${assignment.jobNumber}` : ""}</p>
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
                  <p className="mt-1 text-xs text-muted-foreground">الإضافة اليدوية تسجل الموظف لليوم المحدد، ولا تعدل جدول دوامه.</p>
                </div>
                {editingId && <Button type="button" variant="ghost" size="sm" onClick={clearEditor}><X className="ml-1 h-4 w-4" />إلغاء التعديل</Button>}
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <label className="space-y-1.5 text-sm font-semibold">
                  الموظف
                  <select className="input w-full" value={selectedEmployee} onChange={(event) => setSelectedEmployee(event.target.value)} required disabled={!specialty}>
                    <option value="">اختر الموظف</option>
                    {employeesForSpecialty.map((employee) => {
                      const employeeId = String(employee.id);
                      const works = scheduledIds.has(employeeId);
                      return <option key={employeeId} value={employeeId}>{employee.name}{works ? " · لديه دوام مجدول" : " · ليس يوم عمل مجدولاً"}</option>;
                    })}
                  </select>
                </label>
                <label className="space-y-1.5 text-sm font-semibold">الصفة<input className="input w-full" value={position} onChange={(event) => setPosition(event.target.value)} maxLength={120} /></label>
                <label className="space-y-1.5 text-sm font-semibold">الهاتف<input className="input w-full" value={phone} onChange={(event) => setPhone(event.target.value)} inputMode="tel" maxLength={32} placeholder="اختياري" /></label>
                <label className="space-y-1.5 text-sm font-semibold">ملاحظات<input className="input w-full" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={1000} placeholder="اختياري" /></label>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button type="submit" disabled={saving || loading || !specialty || !selectedEmployee}>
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
            <CardDescription>المعاينة لا تصدر رقماً. يصدر الرقم من سجل الوثائق في قاعدة البيانات عند حفظ نسخة ثابتة.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">المناوبات المسجلة</p><p className="mt-1 text-2xl font-bold">{assignmentsForDocument.length}</p></div>
              <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">عدد الموظفين</p><p className="mt-1 text-2xl font-bold">{new Set(assignmentsForDocument.map((item) => item.employeeId)).size}</p></div>
              <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">حالة الاعتماد</p><p className="mt-1 font-semibold">لا يسجلها نظام المناوبات</p></div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => void previewDocument()} disabled={!assignmentsForDocument.length}>
                <Printer className="ml-2 h-4 w-4" />معاينة وطباعة
              </Button>
              <Button type="button" onClick={() => void issueDocument()} disabled={issuing || loading || !specialty || !assignmentsForDocument.length || !documentsReady}>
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
                <label className="block space-y-1.5 text-sm font-semibold">عنوان الوثيقة<input className="input w-full" value={template.title} maxLength={160} onChange={(event) => setTemplate((current) => ({ ...current, title: event.target.value }))} /></label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1.5 text-sm font-semibold">الترويسة العربية<textarea className="input min-h-20 w-full" value={template.headerRight} onChange={(event) => setTemplate((current) => ({ ...current, headerRight: event.target.value }))} maxLength={500} placeholder="اختياري؛ يستخدم اسم الجهة من الإعدادات عند تركه فارغاً" /></label>
                  <label className="space-y-1.5 text-sm font-semibold">الترويسة الإنجليزية<textarea className="input min-h-20 w-full" dir="ltr" value={template.headerLeft} onChange={(event) => setTemplate((current) => ({ ...current, headerLeft: event.target.value }))} maxLength={500} placeholder="اختياري" /></label>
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
                <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                  <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-primary" checked={template.showLogo} onChange={(event) => setTemplate((current) => ({ ...current, showLogo: event.target.checked }))} />إظهار الشعار من إعدادات المؤسسة</label>
                  <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-primary" checked={template.showWatermarkText} onChange={(event) => setTemplate((current) => ({ ...current, showWatermarkText: event.target.checked }))} />إظهار النص المائي</label>
                </div>
                <div className="flex justify-end border-t pt-3">
                  <Button type="button" variant="outline" onClick={() => void saveDocumentTemplate()} disabled={savingTemplate}>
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
                    <tbody>{monthSummary.map((row) => <tr key={`${row.name}-${row.position}`} className="border-t"><td className="p-3 font-medium">{row.name}</td><td className="p-3">{row.position}</td><td className="p-3 font-bold">{row.count}</td></tr>)}</tbody>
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
