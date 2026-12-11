import { useCallback, useEffect, useMemo, useState } from "react";
import ManagerLayout from "@/components/layout/ManagerLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getEmployees, getSettings } from "@/lib/storage";
import { getBackendCompanyLogoUrl, getBackendDailyRoster, getBackendEmployees, saveBackendDailyRosterAssignment, saveBackendDailyRosterMonth, updateBackendEmployee, type DailyRosterAssignment } from "@/lib/backend";
import { getEmployeeWorkPeriod } from "@/lib/schedule";
import { CalendarDays, Printer, Save, UserPlus } from "lucide-react";
import type { Employee } from "@/types";

const today = new Date();
const monthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
const dateKey = `${monthKey}-${String(today.getDate()).padStart(2, "0")}`;

type ColumnKey = "name" | "position" | "phone" | "notes";
const columnLabels: Record<ColumnKey, string> = { name: "الاسم الثلاثي", position: "الصفة", phone: "رقم الهاتف", notes: "الملاحظات" };
const WATHAEQI_WATERMARK_ROWS = 33;
const WATHAEQI_WATERMARK_COLUMNS = 13;
const DEFAULT_SIGNATORY_ROLE = String.fromCharCode(
  ...new Uint16Array([1585, 1574, 1610, 1587, 32, 1575, 1604, 1602, 1587, 1605]),
);

export default function ManagerDailyRoster() {
  const [month, setMonth] = useState(monthKey);
  const [date, setDate] = useState(dateKey);
  const [specialty, setSpecialty] = useState("");
  const [employees, setEmployees] = useState<Employee[]>(getEmployees());
  const [assignments, setAssignments] = useState<DailyRosterAssignment[]>([]);
  const [selectedEmployee, setSelectedEmployee] = useState("");
  const [monthlyEmployeeIds, setMonthlyEmployeeIds] = useState<string[]>([]);
  const [position, setPosition] = useState("");
  const [positionOptions, setPositionOptions] = useState<string[]>([]);
  const [visiblePositions, setVisiblePositions] = useState<string[]>([]);
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [title, setTitle] = useState("جدول بأسماء المناوبين");
  const [columns, setColumns] = useState<ColumnKey[]>(["name", "position", "phone", "notes"]);
  const [headerRight, setHeaderRight] = useState("الجمهورية العربية السورية\nوزارة الداخلية");
  const [headerLeft, setHeaderLeft] = useState("Syrian Arab Republic\nMinistry of Interior");
  const [signatoryRole, setSignatoryRole] = useState(DEFAULT_SIGNATORY_ROLE);
  const [signatoryName, setSignatoryName] = useState("");
  const [watermarkText, setWatermarkText] = useState("وزارة الداخلية");
  const [watermarkOpacity, setWatermarkOpacity] = useState(12);
  const [watermarkScale, setWatermarkScale] = useState(100);
  const [showLogo, setShowLogo] = useState(true);
  const [showWatermarkText, setShowWatermarkText] = useState(true);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [savingMonth, setSavingMonth] = useState(false);
  const [message, setMessage] = useState("");

  const specialties = useMemo(() => Array.from(new Set(employees.flatMap((employee) => Array.isArray(employee.specialties) ? employee.specialties.map(String) : []))).sort((a, b) => a.localeCompare(b, "ar")), [employees]);
  const employeesForSpecialty = useMemo(() => specialty ? employees.filter((employee) => Array.isArray(employee.specialties) && employee.specialties.map(String).includes(specialty)) : [], [employees, specialty]);
  const dayAssignments = useMemo(() => assignments.filter((item) => item.rosterDate === date), [assignments, date]);
  const employeePosition = useCallback((item: DailyRosterAssignment) => {
    const employee = employees.find((candidate) => String(candidate.id) === String(item.employeeId));
    const employeeSpecialty = employee?.specialties?.map(String).find((value) => value.trim() === String(item.specialty || "").trim()) || employee?.specialties?.map(String).find(Boolean);
    return String(employeeSpecialty || item.position || item.specialty || "مناوب").trim() || "مناوب";
  }, [employees]);
  const scheduledEmployees = useMemo(() => {
    const target = new Date(`${date}T12:00:00`);
    return employeesForSpecialty.filter((employee) => getEmployeeWorkPeriod(employee, target).isWorkDay);
  }, [date, employeesForSpecialty]);
  const availablePositions = useMemo(() => Array.from(new Set([...positionOptions, ...dayAssignments.map(employeePosition), ...employeesForSpecialty.flatMap((employee) => employee.specialties || [])])).filter(Boolean), [positionOptions, dayAssignments, employeesForSpecialty, employeePosition]);
  const monthlySummary = useMemo(() => {
    const grouped = new Map<string, { employeeName: string; position: string; days: Set<string> }>();
    assignments.filter((item) => !visiblePositions.length || visiblePositions.includes(employeePosition(item))).forEach((item) => {
      const positionName = employeePosition(item);
      const key = `${item.employeeId}:${positionName}`;
      const current = grouped.get(key) || { employeeName: item.employeeName || "—", position: positionName, days: new Set<string>() };
      current.days.add(item.rosterDate);
      grouped.set(key, current);
    });
    return Array.from(grouped.values()).map((item) => ({ ...item, count: item.days.size })).sort((a, b) => b.count - a.count || a.employeeName.localeCompare(b.employeeName, "ar"));
  }, [assignments, visiblePositions, employeePosition]);

  const load = async () => {
    setLoading(true);
    setMessage("");
    try {
      const result = await getBackendDailyRoster(month, specialty);
      setAssignments(result.assignments || []);
      const template = result.templates?.[0];
      if (template?.configJson) {
        try {
          const config = JSON.parse(template.configJson) as {
            title?: string;
            columns?: ColumnKey[];
            headerRight?: string;
            headerLeft?: string;
            signatoryRole?: string;
            signatoryName?: string;
            watermarkText?: string;
            watermarkOpacity?: number;
            watermarkScale?: number;
            showLogo?: boolean;
            showWatermarkText?: boolean;
            positions?: string[];
            visiblePositions?: string[];
          };
          if (typeof config.title === "string") setTitle(config.title);
          if (Array.isArray(config.columns)) setColumns(config.columns);
          if (typeof config.headerRight === "string") setHeaderRight(config.headerRight);
          if (typeof config.headerLeft === "string") setHeaderLeft(config.headerLeft);
          if (typeof config.signatoryRole === "string") setSignatoryRole(config.signatoryRole);
          if (typeof config.signatoryName === "string") setSignatoryName(config.signatoryName);
          if (typeof config.watermarkText === "string") setWatermarkText(config.watermarkText);
          if (typeof config.watermarkOpacity === "number") setWatermarkOpacity(config.watermarkOpacity);
          if (typeof config.watermarkScale === "number") setWatermarkScale(config.watermarkScale);
          if (typeof config.showLogo === "boolean") setShowLogo(config.showLogo);
          if (typeof config.showWatermarkText === "boolean") setShowWatermarkText(config.showWatermarkText);
          if (Array.isArray(config.positions)) setPositionOptions(config.positions.map(String).filter(Boolean));
          if (Array.isArray(config.visiblePositions)) setVisiblePositions(config.visiblePositions.map(String).filter(Boolean));
        } catch { /* keep local defaults */ }
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر تحميل جدول المناوبين");
    } finally {
      setLoading(false);
    }
  };

  // The loader intentionally follows the selected month and specialty.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [month, specialty]);
  useEffect(() => {
    getBackendEmployees().then((rows) => { if (Array.isArray(rows)) setEmployees(rows as Employee[]); }).catch(() => undefined);
  }, []);
  useEffect(() => {
    const employee = employees.find((item) => String(item.id) === selectedEmployee);
    if (employee) setPhone(String(employee.phone || ""));
  }, [selectedEmployee, employees]);
  useEffect(() => {
    setPosition(specialty);
    const assigned = dayAssignments.find((item) => item.specialty === specialty);
    const candidate = assigned
      ? scheduledEmployees.find((item) => String(item.id) === String(assigned.employeeId))
      : scheduledEmployees[0];
    setSelectedEmployee(candidate ? String(candidate.id) : "");
  }, [date, specialty, dayAssignments, scheduledEmployees]);
  useEffect(() => {
    setMonthlyEmployeeIds(employeesForSpecialty.map((employee) => String(employee.id)));
  }, [specialty, employeesForSpecialty]);

  const save = async () => {
    if (!date || !specialty || !selectedEmployee) {
      setMessage("اختر التاريخ والاختصاص والموظف أولاً.");
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      const nextPositions = Array.from(new Set([...positionOptions, position].filter(Boolean)));
      const normalizedPhone = phone.trim();
      if (normalizedPhone) {
        const employee = employees.find((item) => String(item.id) === String(selectedEmployee));
        if (String(employee?.phone || "").trim() !== normalizedPhone) {
          const updated = await updateBackendEmployee(selectedEmployee, { phone: normalizedPhone });
          if (updated.employee) {
            setEmployees((current) => current.map((item) => String(item.id) === String(selectedEmployee) ? { ...item, phone: normalizedPhone } : item));
          }
        }
      }
      const selected = employees.find((item) => String(item.id) === String(selectedEmployee));
      const selectedSpecialty = selected?.specialties?.map(String).find((value) => value.trim() === specialty.trim()) || specialty;
      await saveBackendDailyRosterAssignment({ rosterDate: date, specialty, employeeId: selectedEmployee, position: selectedSpecialty, phone, notes, sortOrder: dayAssignments.length, template: { title, columns, headerRight, headerLeft, signatoryRole, signatoryName, watermarkText, watermarkOpacity, watermarkScale, showLogo, showWatermarkText, positions: nextPositions, visiblePositions } });
      setPositionOptions(nextPositions);
      setMessage("تم حفظ المناوب بنجاح.");
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر حفظ المناوب");
    } finally {
      setSaving(false);
    }
  };

  const saveTemplate = async () => {
    setSavingTemplate(true);
    setMessage("");
    try {
      const nextPositions = Array.from(new Set([...positionOptions, ...availablePositions].filter(Boolean)));
      await saveBackendDailyRosterAssignment({ specialty, template: { title, columns, headerRight, headerLeft, signatoryRole, signatoryName, watermarkText, watermarkOpacity, watermarkScale, showLogo, showWatermarkText, positions: nextPositions, visiblePositions } });
      setPositionOptions(nextPositions);
      setMessage("تم حفظ خيارات الوثيقة بنجاح.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر حفظ خيارات الوثيقة");
    } finally {
      setSavingTemplate(false);
    }
  };

  const prepareNextAssignment = () => {
    setSelectedEmployee("");
    setPhone("");
    setNotes("");
  };

  const generateMonthlyRoster = async () => {
    if (!month || !specialty || !monthlyEmployeeIds.length) {
      setMessage("اختر الشهر والاختصاص وموظفاً واحداً على الأقل للتناوب.");
      return;
    }
    setSavingMonth(true);
    setMessage("");
    try {
      const [yearText, monthText] = month.split("-");
      const year = Number(yearText);
      const monthNumber = Number(monthText);
      const daysInMonth = new Date(year, monthNumber, 0).getDate();
      const selected = employees.filter((employee) => monthlyEmployeeIds.includes(String(employee.id)));
      const generated: Array<{ rosterDate: string; employeeId: string; position: string; phone: string; notes: string; sortOrder: number }> = [];
      let rotationCursor = 0;
      for (let day = 1; day <= daysInMonth; day += 1) {
        const rosterDate = `${year}-${String(monthNumber).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        const working = selected.filter((employee) => getEmployeeWorkPeriod(employee, new Date(`${rosterDate}T12:00:00`)).isWorkDay);
        if (!working.length) continue;
        const chosen = working[rotationCursor % working.length];
        rotationCursor += 1;
        const actualSpecialty = chosen.specialties?.map(String).find((value) => value.trim() === specialty.trim()) || specialty;
        generated.push({ rosterDate, employeeId: String(chosen.id), position: actualSpecialty, phone: String(chosen.phone || ""), notes: "", sortOrder: 0 });
      }
      await saveBackendDailyRosterMonth({ month, specialty, assignments: generated, template: { title, columns, headerRight, headerLeft, signatoryRole, signatoryName, watermarkText, watermarkOpacity, watermarkScale, showLogo, showWatermarkText, positions: positionOptions, visiblePositions } });
      setMessage(`تم حساب وحفظ ${generated.length} مناوبة للشهر وفق جدول عمل الموظفين المحددين.`);
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر حساب المناوبات الشهرية");
    } finally {
      setSavingMonth(false);
    }
  };

  const print = async () => {
    const popup = window.open("", "_blank", "width=900,height=1000");
    if (!popup) {
      window.alert("اسمح بفتح النوافذ المنبثقة لطباعة الجدول.");
      return;
    }
    popup.document.title = "جاري تجهيز تقرير المناوبين";
    let assignmentsForPrint = assignments;
    try {
      const latest = await getBackendDailyRoster(month, specialty);
      assignmentsForPrint = latest.assignments || [];
    } catch {
      // Keep the already loaded rows if the refresh is temporarily unavailable.
    }
    const settings = getSettings() as unknown as Record<string, unknown>;
    const department = String(settings.departmentName || "").trim();
    const logo = String(settings.brandLogo || getBackendCompanyLogoUrl());
    const configuredRows = Array.isArray(settings.pageHeaderRows) ? settings.pageHeaderRows as Array<{ right?: string; left?: string }> : [];
    const effectiveHeaderRight = configuredRows.length ? configuredRows.map((row) => String(row.right || "")).join("\n") : headerRight;
    const effectiveHeaderLeft = configuredRows.length ? configuredRows.map((row) => String(row.left || "")).join("\n") : headerLeft;
    const watermark = String(settings.watermarkText || watermarkText || settings.brandName || "حاضر");
    const effectiveOpacity = Number(settings.watermarkOpacityPercent ?? watermarkOpacity);
    const effectiveScale = Number(settings.watermarkScalePercent ?? watermarkScale);
    const effectiveShowLogo = showLogo && settings.headerShowLogo !== false;
    const effectiveLogoSize = Math.max(60, Math.min(240, Number(settings.headerLogoSize || 120)));
    const reference = String(settings.rosterReference || "بـــــلا");
    const headOfDepartment = DEFAULT_SIGNATORY_ROLE;
    const esc = (value: unknown) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const rightHeaderHtml = esc(effectiveHeaderRight).replace(/\n/g, "<br>");
    const leftHeaderHtml = esc(effectiveHeaderLeft).replace(/\n/g, "<br>");
    const signatureRole = signatoryRole || String(settings.rosterSignature || headOfDepartment);
    const signatureName = signatoryName || "";
    const year = Number(month.slice(0, 4));
    const monthNumber = Number(month.slice(5, 7));
    const daysInMonth = new Date(year, monthNumber, 0).getDate();
    const titleHtml = esc(title).replace(/\r?\n/g, "<br>");
    const pages = Array.from({ length: daysInMonth }, (_, index) => {
      const day = `${year}-${String(monthNumber).padStart(2, "0")}-${String(index + 1).padStart(2, "0")}`;
      const rows = assignmentsForPrint.filter((item) => item.rosterDate === day && (!visiblePositions.length || visiblePositions.includes(employeePosition(item))));
      const cells = rows.map((row) => `<tr>${columns.map((column) => `<td>${esc(column === "name" ? row.employeeName || "—" : column === "position" ? employeePosition(row) : column === "phone" ? row.phone || "—" : row.notes || "—")}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${columns.length}">لا يوجد مناوبون مسجلون لهذا اليوم.</td></tr>`;
      const watermarkRows = Array.from({ length: WATHAEQI_WATERMARK_ROWS }, (_, row) => `<div class="watermark-text-row${row % 2 ? " watermark-text-row-offset" : ""}">${Array.from({ length: WATHAEQI_WATERMARK_COLUMNS }, () => `<span>${esc(watermark)}</span>`).join("")}</div>`).join("");
      const stars = `<svg class="stars-svg" viewBox="0 0 58 18" role="img" aria-label="ثلاث نجوم" style="display:block;fill:#c91111;stroke:none"><path fill="#c91111" d="M8.5 1.2 10.4 6l5.8.4-4.4 3.7 1.4 5.6-4.7-3-4.7 3 1.4-5.6L.8 6.4 6.6 6l1.9-4.8Z"/><path fill="#c91111" d="M29 1.2 30.9 6l5.8.4-4.4 3.7 1.4 5.6-4.7-3-4.7 3 1.4-5.6-4.4-3.7 5.8-.4L29 1.2Z"/><path fill="#c91111" d="M49.5 1.2 51.4 6l5.8.4-4.4 3.7 1.4 5.6-4.7-3-4.7 3 1.4-5.6-4.4-3.7 5.8-.4 1.9-4.8Z"/></svg>`;
      const departmentSuffix = department ? `<br>${esc(department)}` : "";
      const titleSuffix = department ? ` في ${esc(department)}` : "";
      return `<section class="page"><div class="page-watermark">${showWatermarkText ? `<div class="watermark-text-pattern">${watermarkRows}</div>` : ""}${effectiveShowLogo && logo ? `<img class="watermark-logo" src="${esc(logo)}" alt="">` : ""}</div><header class="letterhead"><div class="head"><div class="head-side ar">${rightHeaderHtml}${departmentSuffix}</div>${effectiveShowLogo && logo ? `<img class="header-logo" src="${esc(logo)}" alt="الشعار الرسمي">` : `<div class="header-logo-placeholder"></div>`}<div class="head-side en" dir="ltr">${leftHeaderHtml}${departmentSuffix}</div></div><div class="stars-divider"><span class="black-line"></span>${stars}<span class="green-line"></span></div><div class="meta"><span>الرقم: ${esc(reference)}<br>التاريخ: ${day}</span></div><h1>${titleHtml}${titleSuffix}</h1></header><table><thead><tr>${columns.map((column) => `<th>${columnLabels[column]}</th>`).join("")}</tr></thead><tbody>${cells}</tbody></table><footer>${signatureName ? `<strong>${esc(signatureName)}</strong><br>` : ""}<strong>${esc(signatureRole)}</strong></footer></section>`;
    }).join("");
    const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(title)} ${month}</title><style>@font-face{font-family:Amiri;src:url('${window.location.origin}/fonts/amiri-regular.ttf') format('truetype');font-weight:400}@font-face{font-family:Amiri;src:url('${window.location.origin}/fonts/amiri-bold.ttf') format('truetype');font-weight:700}@font-face{font-family:'Aref Ruqaa';src:url('${window.location.origin}/fonts/ArefRuqaa-Regular.ttf') format('truetype');font-weight:400}@page{size:A4 portrait;margin:0}*{box-sizing:border-box}body{margin:0;background:#eef2f7;color:#111827;font-family:Amiri,"Aref Ruqaa",Cairo,Arial,sans-serif}.page{position:relative;overflow:hidden;width:210mm;height:297mm;padding:5mm;display:flex;flex-direction:column;background:#fff;page-break-after:always;break-after:page}.page:last-child{page-break-after:auto}.page-watermark{position:absolute;inset:0;width:210mm;height:297mm;overflow:hidden;pointer-events:none;print-color-adjust:exact}.watermark-logo{position:absolute;z-index:1;top:50%;left:50%;width:93.75%;height:93.75%;transform:translate(-50%,-50%) scale(${Math.max(.4,Math.min(1.8,effectiveScale / 100))});object-fit:contain;opacity:${Math.max(0,Math.min(60,effectiveOpacity)) / 100};filter:none}.watermark-text-pattern{position:absolute;z-index:0;inset:2.4mm 3.2mm 3mm;display:flex;flex-direction:column;align-items:center;justify-content:space-between;overflow:hidden;opacity:${Math.max(0,Math.min(60,effectiveOpacity)) / 100};print-color-adjust:exact}.watermark-text-row{display:flex;flex:0 0 auto;width:max-content;gap:6.16mm;white-space:nowrap}.watermark-text-row-offset{transform:translateX(-10.3mm)}.watermark-text-pattern span{color:#73777d;text-align:center;font-family:"Aref Ruqaa",serif;font-size:11pt;font-weight:400;display:inline-block;transform:scale(${Math.max(.4,Math.min(1.8,effectiveScale / 100))});transform-origin:center;line-height:1;white-space:nowrap}.letterhead,table,footer{position:relative;z-index:2}.head{display:grid;grid-template-columns:minmax(0,1fr) ${Math.max(60, Math.min(240, effectiveLogoSize)) / 3.78}mm minmax(0,1fr);align-items:center;gap:4mm;min-height:${Math.max(60, Math.min(240, effectiveLogoSize)) / 3.78}mm;font-size:11pt;font-weight:800;line-height:1.65}.head-side.ar{text-align:right;direction:rtl}.head-side.en{text-align:left;direction:ltr}.header-logo{width:${Math.max(60, Math.min(240, effectiveLogoSize)) / 3.78}mm;height:${Math.max(60, Math.min(240, effectiveLogoSize)) / 3.78}mm;object-fit:contain;margin:auto}.header-logo-placeholder{width:${Math.max(60, Math.min(240, effectiveLogoSize)) / 3.78}mm;height:${Math.max(60, Math.min(240, effectiveLogoSize)) / 3.78}mm}.stars-divider{display:flex;align-items:center;gap:.38rem;width:100%;min-height:.8rem;margin-top:.2rem;direction:ltr}.stars-divider span{height:.25rem;flex:1 1 0;clip-path:polygon(0 42%,100% 0,100% 100%,0 58%);background:#000}.stars-divider .green-line{background:#04993d;clip-path:polygon(0 0,100% 42%,100% 58%,0 100%)}.stars-svg{width:2.7rem;height:.82rem;flex:0 0 2.7rem;fill:#c91111;overflow:visible}.meta{display:flex;justify-content:flex-start;font-size:11pt;font-weight:700;line-height:1.6;text-align:right}.page h1{text-align:center;font-size:17pt;margin:8mm 0 6mm}.page table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12pt}.page th,.page td{border:1px solid #334155;padding:4mm 3mm;text-align:center;vertical-align:middle;overflow-wrap:anywhere}.page th{background:#e2e8f0;font-weight:900}.page footer{width:min(48%,320px);margin-top:auto;margin-right:auto;margin-left:0;text-align:center;font-size:13pt;font-weight:800;line-height:1.6}@media print{body{background:#fff}.page{margin:0}}</style></head><body>${pages}</body></html>`;
    const printUrl = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    let printed = false;
    const startPrint = async () => {
      if (printed) return;
      printed = true;
      popup.focus();
      try {
        await popup.document.fonts?.ready;
        await Promise.all(Array.from(popup.document.images).map((image) => image.decode?.().catch(() => undefined)));
      } catch { /* printing can continue with fallback fonts/images */ }
      window.setTimeout(() => { popup.print(); URL.revokeObjectURL(printUrl); }, 500);
    };
    popup.location.href = printUrl;
    popup.addEventListener("load", startPrint, { once: true });
    window.setTimeout(() => { void startPrint(); }, 2500);
  };

  return <ManagerLayout title="المناوبون يومياً" subtitle="تخصيص جدول المناوبين اليومي وطباعته شهرياً" actions={<div className="flex flex-wrap gap-2"><Button onClick={() => void saveTemplate()} disabled={savingTemplate}><Save className="ml-2 h-4 w-4" />{savingTemplate ? "جاري الحفظ…" : "حفظ جميع التعديلات"}</Button><Button onClick={print}><Printer className="ml-2 h-4 w-4" />طباعة الشهر</Button></div>}>
    <div dir="rtl" className="space-y-5">
      <Card><CardHeader><CardTitle className="flex items-center gap-2"><CalendarDays className="h-5 w-5 text-primary" />إعداد جدول المناوبين</CardTitle><CardDescription>اختر الشهر والاختصاص ثم أضف الموظفين إلى كل يوم. رقم الهاتف يُجلب تلقائياً من ملف الموظف.</CardDescription></CardHeader><CardContent className="grid gap-4 md:grid-cols-4">
        <label className="space-y-1 text-sm font-semibold">الشهر<input type="month" className="input w-full" value={month} onChange={(event) => { setMonth(event.target.value); setDate(`${event.target.value}-01`); }} /></label>
        <label className="space-y-1 text-sm font-semibold">اليوم<input type="date" className="input w-full" value={date} onChange={(event) => setDate(event.target.value)} /></label>
        <label className="space-y-1 text-sm font-semibold">الاختصاص<select className="input w-full" value={specialty} onChange={(event) => setSpecialty(event.target.value)}><option value="">اختر الاختصاص</option>{specialties.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        <label className="space-y-1 text-sm font-semibold">عنوان التقرير<textarea className="input min-h-20 w-full" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="السطر الأول\nالسطر الثاني" /></label>
      </CardContent></Card>
      <Card><CardHeader><CardTitle>حساب التناوب الشهري</CardTitle><CardDescription>{specialty ? `موظفو اختصاص «${specialty}»: حدد فقط الموظفين الذين سيدخلون في التناوب، ثم سيختار النظام العامل منهم لكل يوم وفق جدول الدوام الإداري أو المناوبة التناوبية.` : "اختر الاختصاص أولاً لتظهر هنا أسماء الموظفين المرتبطين به وتحدد منهم موظفي التناوب."}</CardDescription></CardHeader><CardContent className="space-y-4">{specialty ? <><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{employeesForSpecialty.map((employee) => <label key={String(employee.id)} className="flex items-center gap-2 rounded-lg border p-3 text-sm"><input type="checkbox" checked={monthlyEmployeeIds.includes(String(employee.id))} onChange={() => setMonthlyEmployeeIds((current) => current.includes(String(employee.id)) ? current.filter((id) => id !== String(employee.id)) : [...current, String(employee.id)])} /><span><span className="block font-semibold">{employee.name}</span><span className="text-xs text-muted-foreground">{employee.jobNumber || "بدون رقم وظيفي"}</span></span></label>)}</div>{!employeesForSpecialty.length && <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">لا يوجد موظفون مرتبطون بهذا الاختصاص.</p>}<div className="flex flex-wrap items-center gap-3"><span className="text-sm text-muted-foreground">المحددون: {monthlyEmployeeIds.length} · الشهر: {month || "—"}</span><Button onClick={() => void generateMonthlyRoster()} disabled={savingMonth || !monthlyEmployeeIds.length}><CalendarDays className="ml-2 h-4 w-4" />{savingMonth ? "جاري حساب الشهر…" : "احسب واحفظ تناوب الشهر"}</Button></div></> : <div className="rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground">لم يتم اختيار الاختصاص بعد. اختره من الحقل أعلاه لعرض الموظفين المرتبطين به.</div>}</CardContent></Card>
      <Card><CardHeader><CardTitle>تخصيص الأعمدة</CardTitle></CardHeader><CardContent className="flex flex-wrap gap-4">{(Object.keys(columnLabels) as ColumnKey[]).map((column) => <label key={column} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={columns.includes(column)} onChange={() => setColumns((current) => current.includes(column) ? current.filter((item) => item !== column) : [...current, column])} />{columnLabels[column]}</label>)}</CardContent></Card>
      <Card><CardHeader><CardTitle>إعدادات الوثيقة الرسمية</CardTitle><CardDescription>مطابقة لنمط Wathaeqi: رأس ثلاثي الأعمدة، علامة مائية قابلة للتحكم، وفاصل ثلاث نجوم وتوقيع مستقل.</CardDescription></CardHeader><CardContent className="grid gap-4 md:grid-cols-2"><label className="space-y-1 text-sm font-semibold">الرأس العربي<textarea className="input min-h-20 w-full" value={headerRight} onChange={(event) => setHeaderRight(event.target.value)} /></label><label className="space-y-1 text-sm font-semibold">الرأس الإنكليزي<textarea className="input min-h-20 w-full" dir="ltr" value={headerLeft} onChange={(event) => setHeaderLeft(event.target.value)} /></label><label className="space-y-1 text-sm font-semibold">صفة الموقّع<input className="input w-full" value={signatoryRole} onChange={(event) => setSignatoryRole(event.target.value)} /></label><label className="space-y-1 text-sm font-semibold">اسم الموقّع<input className="input w-full" value={signatoryName} onChange={(event) => setSignatoryName(event.target.value)} /></label><label className="space-y-1 text-sm font-semibold">نص العلامة المائية<input className="input w-full" value={watermarkText} onChange={(event) => setWatermarkText(event.target.value)} /></label><label className="space-y-1 text-sm font-semibold">شفافية العلامة المائية (%)<input type="number" min="0" max="60" className="input w-full" value={watermarkOpacity} onChange={(event) => setWatermarkOpacity(Number(event.target.value))} /></label><label className="space-y-1 text-sm font-semibold">حجم شعار العلامة المائية (%)<input type="number" min="40" max="180" className="input w-full" value={watermarkScale} onChange={(event) => setWatermarkScale(Number(event.target.value))} /></label><div className="flex flex-wrap items-center gap-5 pt-6 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={showLogo} onChange={(event) => setShowLogo(event.target.checked)} />إظهار الشعار</label><label className="flex items-center gap-2"><input type="checkbox" checked={showWatermarkText} onChange={(event) => setShowWatermarkText(event.target.checked)} />إظهار النص المائي</label></div><div className="md:col-span-2 flex items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3"><div><p className="text-sm font-bold">حفظ إعدادات الوثيقة</p><p className="text-xs text-muted-foreground">يتم حفظ هذه الخيارات للقالب العام، أو للاختصاص المحدد إذا اخترت اختصاصاً.</p></div><Button onClick={() => void saveTemplate()} disabled={savingTemplate}><Save className="ml-2 h-4 w-4" />{savingTemplate ? "جاري الحفظ…" : "حفظ التعديلات"}</Button></div></CardContent></Card>
      <Card><CardHeader><CardTitle className="flex items-center gap-2"><UserPlus className="h-5 w-5 text-primary" />اختيار المناوب حسب الاختصاص</CardTitle><CardDescription>اختر الاختصاص أولاً؛ ستظهر هنا فقط أسماء الموظفين العاملين فعلياً في هذا اليوم وفق جدول دوامهم. يمكنك اختيار موظف آخر وإضافته إلى اليوم نفسه.</CardDescription></CardHeader><CardContent className="grid gap-4 md:grid-cols-5"><div className="rounded-lg border bg-muted/20 p-3 text-sm md:col-span-2"><div className="font-semibold">الاختصاص المحدد</div><div className="mt-1 text-primary">{specialty || "لم يتم اختيار اختصاص"}</div><div className="mt-2 text-xs text-muted-foreground">الموظفون العاملون فعلياً: {scheduledEmployees.length}</div></div><label className="space-y-1 text-sm font-semibold md:col-span-3">الموظف العامل فعلياً<select className="input w-full" value={selectedEmployee} onChange={(event) => setSelectedEmployee(event.target.value)} disabled={!specialty}><option value="">{specialty ? "اختر الموظف" : "اختر الاختصاص أولاً"}</option>{scheduledEmployees.map((employee) => <option key={String(employee.id)} value={String(employee.id)}>{employee.name} — {employee.jobNumber}{dayAssignments.some((item) => String(item.employeeId) === String(employee.id)) ? " (مضاف لهذا اليوم)" : ""}</option>)}</select></label><label className="space-y-1 text-sm font-semibold">الهاتف<input className="input w-full" value={phone} onChange={(event) => setPhone(event.target.value)} /></label><label className="space-y-1 text-sm font-semibold md:col-span-2">الملاحظات<input className="input w-full" value={notes} onChange={(event) => setNotes(event.target.value)} /></label><div className="flex flex-wrap gap-2 md:col-span-5"><Button onClick={save} disabled={saving || !specialty || !selectedEmployee}><Save className="ml-2 h-4 w-4" />{saving ? "جاري الحفظ…" : "حفظ المناوب"}</Button><Button variant="outline" onClick={prepareNextAssignment} disabled={!specialty}><UserPlus className="ml-2 h-4 w-4" />إضافة مناوب آخر</Button></div></CardContent></Card>
      <Card><CardHeader><CardTitle>الصفات الظاهرة في التقرير</CardTitle><CardDescription>اتركها بدون تحديد لإظهار جميع الصفات المحفوظة، أو حدد صفات بعينها لتظهر في الطباعة.</CardDescription></CardHeader><CardContent className="flex flex-wrap gap-4">{availablePositions.map((item) => <label key={item} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!visiblePositions.length || visiblePositions.includes(item)} onChange={() => setVisiblePositions((current) => current.length ? current.includes(item) ? current.filter((value) => value !== item) : [...current, item] : availablePositions.filter((value) => value !== item))} />{item}</label>)}</CardContent></Card>
      <Card><CardHeader><CardTitle>ملخص المناوبات حتى نهاية الشهر</CardTitle><CardDescription>يُحسب عدد الأيام الفعلية المسجلة لكل موظف وصفة من اليوم الأول حتى آخر يوم في الشهر المختار.</CardDescription></CardHeader><CardContent><div className="overflow-x-auto"><table className="w-full text-right text-sm"><thead><tr className="border-b"><th className="p-2">الموظف</th><th className="p-2">الصفة</th><th className="p-2">عدد الأيام</th></tr></thead><tbody>{monthlySummary.map((row) => <tr key={`${row.employeeName}-${row.position}`} className="border-b"><td className="p-2">{row.employeeName}</td><td className="p-2">{row.position}</td><td className="p-2 font-bold">{row.count}</td></tr>)}{!monthlySummary.length && <tr><td colSpan={3} className="p-4 text-center text-muted-foreground">لا توجد مناوبات مسجلة لهذا الشهر.</td></tr>}</tbody></table></div></CardContent></Card>
      {message && <div className="rounded-xl border border-primary/30 bg-primary/5 p-3 text-sm font-semibold">{message}</div>}
      <Card><CardHeader><CardTitle>مناوبو {date}</CardTitle><CardDescription>{loading ? "جاري التحميل…" : `عدد المناوبين: ${dayAssignments.length}`}</CardDescription></CardHeader><CardContent><div className="overflow-x-auto"><table className="w-full text-right text-sm"><thead><tr className="border-b"><th className="p-2">الاسم</th><th className="p-2">الاختصاص</th><th className="p-2">الصفة</th><th className="p-2">الهاتف</th><th className="p-2">الملاحظات</th></tr></thead><tbody>{dayAssignments.map((row) => <tr key={row.id} className="border-b"><td className="p-2">{row.employeeName || "—"}</td><td className="p-2">{row.specialty}</td><td className="p-2">{employeePosition(row)}</td><td className="p-2">{row.phone || "—"}</td><td className="p-2">{row.notes || "—"}</td></tr>)}{!dayAssignments.length && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">لا توجد مناوبات محفوظة لهذا اليوم.</td></tr>}</tbody></table></div></CardContent></Card>
    </div>
  </ManagerLayout>;
}
