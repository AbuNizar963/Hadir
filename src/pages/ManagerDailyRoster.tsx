import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ManagerLayout from "@/components/layout/ManagerLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getEmployees, getSettings } from "@/lib/storage";
import {
  getBackendCompanyLogoUrl,
  getBackendDailyRoster,
  getBackendEmployees,
  saveBackendDailyRosterAssignment,
  saveBackendDailyRosterMonth,
  deleteBackendDailyRosterAssignment,
  type DailyRosterAssignment,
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
  RefreshCw,
  Settings2,
  Users,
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

const today = new Date();
const monthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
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

export default function ManagerDailyRoster() {
  const [month, setMonth] = useState(monthKey);
  const [selectedSpecialties, setSelectedSpecialties] = useState<string[]>([]);
  const [employees, setEmployees] = useState<Employee[]>(getEmployees());
  const [assignments, setAssignments] = useState<DailyRosterAssignment[]>([]);
  const [template, setTemplate] = useState<RosterTemplate>(defaultTemplate);
  const [loading, setLoading] = useState(false);
  const [savingAssignmentKeys, setSavingAssignmentKeys] = useState<string[]>([]);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [specialtySearch, setSpecialtySearch] = useState("");
  const [employeeSearch, setEmployeeSearch] = useState("");
  const loadSequence = useRef(0);
  const templateLoaded = useRef(false);

  const specialties = useMemo(
    () => Array.from(new Set(employees.flatMap((employee) =>
      Array.isArray(employee.specialties) ? employee.specialties.map(String) : [],
    ))).sort((left, right) => left.localeCompare(right, "ar")),
    [employees],
  );
  const selectedSpecialtySet = useMemo(() => new Set(selectedSpecialties), [selectedSpecialties]);
  const filteredSpecialties = useMemo(() => specialties.filter((item) => item.toLocaleLowerCase("ar").includes(specialtySearch.trim().toLocaleLowerCase("ar"))), [specialties, specialtySearch]);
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
  const scheduledEmployees = useMemo(
    () => employeesForSpecialties.filter((employee) => monthDateKeys.some((rosterDate) => isEmployeeScheduledOnDate(employee, rosterDate, getSystemTimeZone()))),
    [employeesForSpecialties, monthDateKeys],
  );
  const filteredScheduledEmployees = useMemo(() => scheduledEmployees.filter((employee) => `${employee.name} ${employee.phone || ""}`.toLocaleLowerCase("ar").includes(employeeSearch.trim().toLocaleLowerCase("ar"))), [scheduledEmployees, employeeSearch]);
  const scheduledDayCount = useCallback((employee: Employee) => monthDateKeys.filter((rosterDate) => isEmployeeScheduledOnDate(employee, rosterDate, getSystemTimeZone())).length, [monthDateKeys]);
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

  return (
    <ManagerLayout
      title="المناوبون يومياً"
      subtitle="اختيار اختصاصات وموظفين الشهر وفق جداول الدوام الفعلية"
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
              نطاق المناوبات الشهري
            </CardTitle>
            <CardDescription>
              اختر الشهر والاختصاصات المطلوبة. يحتسب Hadir أهلية كل موظف تلقائياً من جدول دوامه الفعلي في جميع أيام الشهر.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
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
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => {
                  const next = Array.from(new Set([...selectedSpecialties, ...filteredSpecialties]));
                  setSelectedSpecialties(next);
                  setTemplate((current) => ({ ...current, savedSpecialties: next }));
                }} disabled={!filteredSpecialties.length}>تحديد الظاهر</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => {
                  setSelectedSpecialties([]);
                  setTemplate((current) => ({ ...current, savedSpecialties: [] }));
                }} disabled={!selectedSpecialties.length}>إلغاء التحديد</Button>
              </div>
              {specialties.length === 0 ? (
                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">لا توجد اختصاصات مسجلة في ملفات الموظفين.</p>
              ) : filteredSpecialties.length === 0 ? (
                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">لا توجد نتائج مطابقة للبحث.</p>
              ) : (
                <div className="grid max-h-64 gap-2 overflow-y-auto rounded-xl border p-3 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredSpecialties.map((item) => {
                    const checked = selectedSpecialties.includes(item);
                    const count = employees.filter((employee) => Array.isArray(employee.specialties) && employee.specialties.map(String).includes(item)).length;
                    return (
                      <label key={item} className={\`flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm transition-colors hover:bg-muted/40 \${checked ? "border-primary bg-primary/5" : "border-border"}\`}>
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

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Users className="h-5 w-5 text-primary" />الموظفون المجدولون خلال الشهر</CardTitle>
            <CardDescription>
              يعرض Hadir الموظفين الذين يتقاطع اختصاصهم مع الاختيارات ويشملهم جدول الدوام في يوم واحد على الأقل من الشهر. اختر الموظف مرة واحدة ليُدرج تلقائياً في جميع أيام مناوباته.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <input type="search" className="input w-full" value={employeeSearch} onChange={(event) => setEmployeeSearch(event.target.value)} placeholder="ابحث باسم الموظف أو رقم الهاتف..." aria-label="البحث عن موظف" disabled={!selectedSpecialties.length} />
            {!selectedSpecialties.length ? (
              <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">اختر اختصاصاً واحداً أو أكثر لعرض الموظفين المجدولين خلال الشهر.</p>
            ) : filteredScheduledEmployees.length === 0 ? (
              <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">لا يوجد موظفون مطابقون لبحثك ومجدولون خلال هذا الشهر.</p>
            ) : (
              <div className="space-y-3">
                {selectedSpecialties.map((specialty) => {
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
                            <label key={key} className={\`flex min-w-0 cursor-pointer items-center gap-3 p-3 transition-colors hover:bg-muted/30 \${selected ? "bg-primary/[0.03]" : ""}\`}>
                              <input type="checkbox" className="h-5 w-5 shrink-0 accent-primary" checked={selected} disabled={loading} onChange={(event) => toggleAssignment(employee, specialty, event.target.checked)} aria-label={\`اختيار \${employee.name} لاختصاص \${specialty}\`} />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate font-semibold">{employee.name}</span>
                                <span className="mt-0.5 block text-xs text-muted-foreground">{shiftLabel}{startTime && endTime ? \` · \${startTime} – \${endTime}\` : ""}</span>
                              </span>
                              <span className="shrink-0 text-left text-xs text-muted-foreground" dir="ltr">{employee.phone || "—"}</span>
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

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3">
          <div className="text-sm text-muted-foreground">وثيقة {month} · {selectedSpecialties.length} اختصاص محدد</div>
          <details className="relative">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary/90">
              <Printer className="h-4 w-4" />إخراج الوثيقة
              <span aria-hidden="true">⌄</span>
            </summary>
            <div className="absolute left-0 z-20 mt-2 grid min-w-52 gap-1 rounded-xl border bg-popover p-2 text-popover-foreground shadow-lg">
              <button type="button" className="rounded-lg px-3 py-2 text-right text-sm hover:bg-muted disabled:opacity-50" disabled={!selectedSpecialties.length || loading} onClick={() => void previewDocument()}>
                معاينة وطباعة
              </button>
              <button type="button" className="rounded-lg px-3 py-2 text-right text-sm hover:bg-muted disabled:opacity-50" disabled={!selectedSpecialties.length || loading} onClick={() => void (async () => {
                setError("");
                try { await downloadDailyRosterPdf(buildPreviewContent()); }
                catch (cause) { setError(cause instanceof Error ? cause.message : "تعذر تنزيل ملف PDF."); }
              })()}>
                تنزيل PDF مباشرة
              </button>
            </div>
          </details>
        </div>
        <Card>
          <CardContent className="pt-6">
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
          </CardContent>
        </Card>
      </main>
    </ManagerLayout>
  );
}
