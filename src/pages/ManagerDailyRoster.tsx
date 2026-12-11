import { useEffect, useMemo, useState } from "react";
import ManagerLayout from "@/components/layout/ManagerLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getEmployees, getSettings } from "@/lib/storage";
import { getBackendDailyRoster, getBackendEmployees, saveBackendDailyRosterAssignment, type DailyRosterAssignment } from "@/lib/backend";
import { CalendarDays, Printer, Save, UserPlus } from "lucide-react";
import type { Employee } from "@/types";

const today = new Date();
const monthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
const dateKey = `${monthKey}-${String(today.getDate()).padStart(2, "0")}`;

type ColumnKey = "name" | "position" | "phone" | "notes";
const columnLabels: Record<ColumnKey, string> = { name: "الاسم الثلاثي", position: "الصفة", phone: "رقم الهاتف", notes: "الملاحظات" };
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
  const [position, setPosition] = useState("مناوب");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [title, setTitle] = useState("جدول بأسماء المناوبين");
  const [columns, setColumns] = useState<ColumnKey[]>(["name", "position", "phone", "notes"]);
  const [headerRight, setHeaderRight] = useState("الجمهورية العربية السورية\nوزارة الداخلية");
  const [headerLeft, setHeaderLeft] = useState("Syrian Arab Republic\nMinistry of Interior");
  const [signatoryRole, setSignatoryRole] = useState(DEFAULT_SIGNATORY_ROLE);
  const [signatoryName, setSignatoryName] = useState("");
  const [watermarkText, setWatermarkText] = useState("وزارة الداخلية");
  const [watermarkOpacity, setWatermarkOpacity] = useState(8);
  const [watermarkScale, setWatermarkScale] = useState(100);
  const [showLogo, setShowLogo] = useState(true);
  const [showWatermarkText, setShowWatermarkText] = useState(true);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const specialties = useMemo(() => Array.from(new Set(employees.flatMap((employee) => Array.isArray(employee.specialties) ? employee.specialties.map(String) : []))).sort((a, b) => a.localeCompare(b, "ar")), [employees]);
  const employeesForSpecialty = useMemo(() => employees.filter((employee) => !specialty || (Array.isArray(employee.specialties) && employee.specialties.map(String).includes(specialty))), [employees, specialty]);
  const dayAssignments = assignments.filter((item) => item.rosterDate === date);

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
          };
          if (config.title) setTitle(config.title);
          if (Array.isArray(config.columns) && config.columns.length) setColumns(config.columns);
          if (config.headerRight) setHeaderRight(config.headerRight);
          if (config.headerLeft) setHeaderLeft(config.headerLeft);
          if (config.signatoryRole) setSignatoryRole(config.signatoryRole);
          if (config.signatoryName) setSignatoryName(config.signatoryName);
          if (config.watermarkText) setWatermarkText(config.watermarkText);
          if (typeof config.watermarkOpacity === "number") setWatermarkOpacity(config.watermarkOpacity);
          if (typeof config.watermarkScale === "number") setWatermarkScale(config.watermarkScale);
          if (typeof config.showLogo === "boolean") setShowLogo(config.showLogo);
          if (typeof config.showWatermarkText === "boolean") setShowWatermarkText(config.showWatermarkText);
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

  const save = async () => {
    if (!date || !specialty || !selectedEmployee) {
      setMessage("اختر التاريخ والاختصاص والموظف أولاً.");
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      await saveBackendDailyRosterAssignment({ rosterDate: date, specialty, employeeId: selectedEmployee, position, phone, notes, sortOrder: dayAssignments.length, template: { title, columns, headerRight, headerLeft, signatoryRole, signatoryName, watermarkText, watermarkOpacity, watermarkScale, showLogo, showWatermarkText } });
      setMessage("تم حفظ المناوب بنجاح.");
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر حفظ المناوب");
    } finally {
      setSaving(false);
    }
  };

  const print = () => {
    const settings = getSettings() as unknown as Record<string, unknown>;
    const department = String(settings.departmentName || "قسم المناوبات");
    const logo = String(settings.logoUrl || settings.brandLogo || "");
    const watermark = watermarkText || String(settings.watermarkText || settings.brandName || "حاضر");
    const reference = String(settings.rosterReference || "بـــــلا");
    const headOfDepartment = DEFAULT_SIGNATORY_ROLE;
    const esc = (value: unknown) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const rightHeaderHtml = esc(headerRight).replace(/\n/g, "<br>");
    const leftHeaderHtml = esc(headerLeft).replace(/\n/g, "<br>");
    const signatureRole = signatoryRole || String(settings.rosterSignature || headOfDepartment);
    const signatureName = signatoryName || "";
    const year = Number(month.slice(0, 4));
    const monthNumber = Number(month.slice(5, 7));
    const daysInMonth = new Date(year, monthNumber, 0).getDate();
    const pages = Array.from({ length: daysInMonth }, (_, index) => {
      const day = `${year}-${String(monthNumber).padStart(2, "0")}-${String(index + 1).padStart(2, "0")}`;
      const rows = assignments.filter((item) => item.rosterDate === day);
      const cells = rows.map((row) => `<tr>${columns.map((column) => `<td>${esc(column === "name" ? row.employeeName || "—" : column === "position" ? row.position || "مناوب" : column === "phone" ? row.phone || "—" : row.notes || "—")}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${columns.length}">لا يوجد مناوبون مسجلون لهذا اليوم.</td></tr>`;
      return `<section class="page"><div class="watermark">${showWatermarkText ? `<div>${Array(7).fill(`<span>${esc(watermark)}</span>`).join("")}</div>` : ""}${showLogo && logo ? `<img src="${esc(logo)}" alt="">` : ""}</div><header><div class="head"><div>${rightHeaderHtml}<br>${esc(department)}</div>${showLogo && logo ? `<img src="${esc(logo)}" alt="الشعار">` : "<div></div>"}<div dir="ltr">${leftHeaderHtml}<br>${esc(department)}</div></div><div class="stars"><span></span><b>★ ★ ★</b><span></span></div><div class="meta"><span>الرقم: ${esc(reference)}</span><span>التاريخ: ${day}</span></div><h1>${esc(title)} في ${esc(department)}</h1></header><table><thead><tr>${columns.map((column) => `<th>${columnLabels[column]}</th>`).join("")}</tr></thead><tbody>${cells}</tbody></table><footer><strong>${esc(signatureRole)}</strong>${signatureName ? `<br>${esc(signatureName)}` : ""}</footer></section>`;
    }).join("");
    const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(title)} ${month}</title><style>@page{size:A4 portrait;margin:0}*{box-sizing:border-box}body{margin:0;background:#eef2f7;color:#111827;font-family:Cairo,Arial,sans-serif}.page{position:relative;overflow:hidden;width:210mm;height:297mm;padding:13mm 14mm;display:flex;flex-direction:column;background:#fff;page-break-after:always}.page:last-child{page-break-after:auto}.watermark{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;opacity:${Math.max(0, Math.min(60, watermarkOpacity)) / 100};pointer-events:none}.watermark img{width:${Math.max(40, Math.min(180, watermarkScale))}mm;height:${Math.max(40, Math.min(180, watermarkScale))}mm;object-fit:contain;filter:grayscale(1)}.watermark>div{position:absolute;inset:15mm;display:flex;flex-wrap:wrap;align-content:space-around;justify-content:space-around;gap:24mm 18mm;transform:rotate(-28deg);font-size:11px;color:#64748b}.watermark span{white-space:nowrap}.head,table,footer{position:relative;z-index:1}.head{display:grid;grid-template-columns:1fr 28mm 1fr;align-items:center;gap:6mm;font-size:11px;font-weight:800;line-height:1.65}.head img{width:26mm;height:26mm;object-fit:contain;margin:auto}.stars{display:flex;align-items:center;gap:4mm;margin:3mm 0 2mm}.stars span{height:1px;flex:1;background:linear-gradient(90deg,#111827 0 50%,#16824a 50%)}.stars b{color:#b91c2b;letter-spacing:1mm}.meta{display:flex;justify-content:space-between;font-size:11px;font-weight:700}.page h1{text-align:center;font-size:17px;margin:8mm 0 6mm}.page table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px}.page th,.page td{border:1px solid #334155;padding:4mm 3mm;text-align:center;vertical-align:middle;overflow-wrap:anywhere}.page th{background:#e2e8f0;font-weight:900}.page footer{margin-top:auto;text-align:left;font-size:13px;font-weight:800}@media print{body{background:#fff}}</style></head><body>${pages}</body></html>`;
    const printUrl = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const popup = window.open(printUrl, "_blank", "width=900,height=1000");
    if (!popup) { URL.revokeObjectURL(printUrl); window.alert("اسمح بفتح النوافذ المنبثقة لطباعة الجدول."); return; }
    let printed = false;
    const startPrint = () => {
      if (printed) return;
      printed = true;
      popup.focus();
      window.setTimeout(() => { popup.print(); URL.revokeObjectURL(printUrl); }, 300);
    };
    popup.addEventListener("load", startPrint, { once: true });
    window.setTimeout(startPrint, 1500);
  };

  return <ManagerLayout title="المناوبون يومياً" subtitle="تخصيص جدول المناوبين اليومي وطباعته شهرياً" actions={<Button onClick={print}><Printer className="ml-2 h-4 w-4" />طباعة الشهر</Button>}>
    <div dir="rtl" className="space-y-5">
      <Card><CardHeader><CardTitle className="flex items-center gap-2"><CalendarDays className="h-5 w-5 text-primary" />إعداد جدول المناوبين</CardTitle><CardDescription>اختر الشهر والاختصاص ثم أضف الموظفين إلى كل يوم. رقم الهاتف يُجلب تلقائياً من ملف الموظف.</CardDescription></CardHeader><CardContent className="grid gap-4 md:grid-cols-4">
        <label className="space-y-1 text-sm font-semibold">الشهر<input type="month" className="input w-full" value={month} onChange={(event) => { setMonth(event.target.value); setDate(`${event.target.value}-01`); }} /></label>
        <label className="space-y-1 text-sm font-semibold">اليوم<input type="date" className="input w-full" value={date} onChange={(event) => setDate(event.target.value)} /></label>
        <label className="space-y-1 text-sm font-semibold">الاختصاص<select className="input w-full" value={specialty} onChange={(event) => setSpecialty(event.target.value)}><option value="">اختر الاختصاص</option>{specialties.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        <label className="space-y-1 text-sm font-semibold">عنوان التقرير<input className="input w-full" value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      </CardContent></Card>
      <Card><CardHeader><CardTitle>تخصيص الأعمدة</CardTitle></CardHeader><CardContent className="flex flex-wrap gap-4">{(Object.keys(columnLabels) as ColumnKey[]).map((column) => <label key={column} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={columns.includes(column)} onChange={() => setColumns((current) => current.includes(column) ? current.filter((item) => item !== column) : [...current, column])} />{columnLabels[column]}</label>)}</CardContent></Card>
      <Card><CardHeader><CardTitle>إعدادات الوثيقة الرسمية</CardTitle><CardDescription>مطابقة لنمط Wathaeqi: رأس ثلاثي الأعمدة، علامة مائية قابلة للتحكم، وفاصل ثلاث نجوم وتوقيع مستقل.</CardDescription></CardHeader><CardContent className="grid gap-4 md:grid-cols-2"><label className="space-y-1 text-sm font-semibold">الرأس العربي<textarea className="input min-h-20 w-full" value={headerRight} onChange={(event) => setHeaderRight(event.target.value)} /></label><label className="space-y-1 text-sm font-semibold">الرأس الإنكليزي<textarea className="input min-h-20 w-full" dir="ltr" value={headerLeft} onChange={(event) => setHeaderLeft(event.target.value)} /></label><label className="space-y-1 text-sm font-semibold">صفة الموقّع<input className="input w-full" value={signatoryRole} onChange={(event) => setSignatoryRole(event.target.value)} /></label><label className="space-y-1 text-sm font-semibold">اسم الموقّع<input className="input w-full" value={signatoryName} onChange={(event) => setSignatoryName(event.target.value)} /></label><label className="space-y-1 text-sm font-semibold">نص العلامة المائية<input className="input w-full" value={watermarkText} onChange={(event) => setWatermarkText(event.target.value)} /></label><label className="space-y-1 text-sm font-semibold">شفافية العلامة المائية (%)<input type="number" min="0" max="60" className="input w-full" value={watermarkOpacity} onChange={(event) => setWatermarkOpacity(Number(event.target.value))} /></label><label className="space-y-1 text-sm font-semibold">حجم شعار العلامة المائية (%)<input type="number" min="40" max="180" className="input w-full" value={watermarkScale} onChange={(event) => setWatermarkScale(Number(event.target.value))} /></label><div className="flex flex-wrap items-center gap-5 pt-6 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={showLogo} onChange={(event) => setShowLogo(event.target.checked)} />إظهار الشعار</label><label className="flex items-center gap-2"><input type="checkbox" checked={showWatermarkText} onChange={(event) => setShowWatermarkText(event.target.checked)} />إظهار النص المائي</label></div><p className="md:col-span-2 text-xs text-muted-foreground">يُحفظ هذا القالب عند الضغط على «حفظ المناوب» ويُطبّق على الاختصاص المحدد.</p></CardContent></Card>
      <Card><CardHeader><CardTitle className="flex items-center gap-2"><UserPlus className="h-5 w-5 text-primary" />إضافة أو تعديل مناوب</CardTitle></CardHeader><CardContent className="grid gap-4 md:grid-cols-5"><label className="space-y-1 text-sm font-semibold md:col-span-2">الموظف<select className="input w-full" value={selectedEmployee} onChange={(event) => setSelectedEmployee(event.target.value)}><option value="">اختر الموظف</option>{employeesForSpecialty.map((employee) => <option key={String(employee.id)} value={String(employee.id)}>{employee.name}</option>)}</select></label><label className="space-y-1 text-sm font-semibold">الصفة<input className="input w-full" value={position} onChange={(event) => setPosition(event.target.value)} /></label><label className="space-y-1 text-sm font-semibold">الهاتف<input className="input w-full" value={phone} onChange={(event) => setPhone(event.target.value)} /></label><label className="space-y-1 text-sm font-semibold">الملاحظات<input className="input w-full" value={notes} onChange={(event) => setNotes(event.target.value)} /></label><Button className="md:col-span-5 md:w-fit" onClick={save} disabled={saving}><Save className="ml-2 h-4 w-4" />{saving ? "جاري الحفظ…" : "حفظ المناوب"}</Button></CardContent></Card>
      {message && <div className="rounded-xl border border-primary/30 bg-primary/5 p-3 text-sm font-semibold">{message}</div>}
      <Card><CardHeader><CardTitle>مناوبو {date}</CardTitle><CardDescription>{loading ? "جاري التحميل…" : `عدد المناوبين: ${dayAssignments.length}`}</CardDescription></CardHeader><CardContent><div className="overflow-x-auto"><table className="w-full text-right text-sm"><thead><tr className="border-b"><th className="p-2">الاسم</th><th className="p-2">الاختصاص</th><th className="p-2">الصفة</th><th className="p-2">الهاتف</th><th className="p-2">الملاحظات</th></tr></thead><tbody>{dayAssignments.map((row) => <tr key={row.id} className="border-b"><td className="p-2">{row.employeeName || "—"}</td><td className="p-2">{row.specialty}</td><td className="p-2">{row.position || "مناوب"}</td><td className="p-2">{row.phone || "—"}</td><td className="p-2">{row.notes || "—"}</td></tr>)}{!dayAssignments.length && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">لا توجد مناوبات محفوظة لهذا اليوم.</td></tr>}</tbody></table></div></CardContent></Card>
    </div>
  </ManagerLayout>;
}
