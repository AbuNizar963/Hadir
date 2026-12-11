import { useCallback, useEffect, useMemo, useState } from "react";
import ManagerLayout from "@/components/layout/ManagerLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { downloadCSV } from "@/lib/csv";
import { XLSX, autoFitColumns, styleExcelTable, setExcelRtl } from "@/lib/excelExport";
import { generateProfessionalReportPdf } from "@/lib/professionalPdf";
import { getBackendEmployees, getBackendHrLeaveReport, getBackendHrLeaveTypes, type HrLeaveReport } from "@/lib/backend";
import { getSystemTimeZone } from "@/lib/systemTimezone";
import { AlertTriangle, Download, RefreshCw } from "lucide-react";

type ReportTab = "requests" | "balances" | "movements" | "permissions";

const todayKey = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: getSystemTimeZone() }).format(new Date());
const monthStart = (value: string) => value.slice(0, 7) + "-01";
const minutesLabel = (value: unknown) => {
  const minutes = Math.max(0, Number(value) || 0);
  return `${Math.floor(minutes / 60)}س ${minutes % 60}د`;
};
const dateLabel = (value: unknown) => {
  if (!value) return "—";
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleString("ar-EG");
};
const statusLabel = (value: unknown) => {
  const labels: Record<string, string> = {
    pending: "قيد المراجعة",
    approved: "معتمد",
    extended: "ممدد",
    returned: "مغلق/معاد",
    rejected: "مرفوض",
    cancelled: "ملغى",
    partially_cancelled: "ملغى جزئياً",
  };
  return labels[String(value || "")] || String(value || "—");
};
const leaveRequestStatusLabel = (row: Record<string, unknown>) => {
  if (row.status !== "returned") return statusLabel(row.status);
  if (row.completed_at !== null && row.completed_at !== undefined) return "مكتمل";
  if (row.actual_return_at !== null && row.actual_return_at !== undefined) return "عودة مبكرة";
  return "معاد للتعديل";
};

const tabLabels: Record<ReportTab, string> = {
  requests: "طلبات الإجازات",
  balances: "الأرصدة",
  movements: "حركات الرصيد",
  permissions: "الأذونات الزمنية",
};

export default function HrLeaveReports() {
  const today = todayKey();
  const [from, setFrom] = useState(monthStart(today));
  const [to, setTo] = useState(today);
  const [employeeId, setEmployeeId] = useState("");
  const [leaveTypeId, setLeaveTypeId] = useState("");
  const [employees, setEmployees] = useState<Array<{ id: string; name: string; jobNumber?: string }>>([]);
  const [leaveTypes, setLeaveTypes] = useState<Array<{ id: string; name: string }>>([]);
  const [leaveTypesStatus, setLeaveTypesStatus] = useState<
    "loading" | "ready" | "error"
  >("loading");
  const [tab, setTab] = useState<ReportTab>("requests");
  const [report, setReport] = useState<HrLeaveReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
      setError("حدد فترة زمنية صحيحة.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      setReport(await getBackendHrLeaveReport(from, to, employeeId || undefined, leaveTypeId || undefined));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر تحميل تقرير الموارد البشرية.");
    } finally {
      setLoading(false);
    }
  }, [from, to, employeeId, leaveTypeId]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      getBackendEmployees().catch(() => []),
      getBackendHrLeaveTypes("admin"),
    ])
      .then(([employeeRows, leaveTypeRows]) => {
        if (!active) return;
        setEmployees(employeeRows.map((row) => ({
          id: String(row.id),
          name: String(row.name || row.id),
          jobNumber: row.jobNumber ? String(row.jobNumber) : undefined,
        })));
        setLeaveTypes(leaveTypeRows.map((row) => ({ id: String(row.id), name: String(row.name || row.id) })));
        setLeaveTypesStatus("ready");
      })
      .catch(() => {
        if (active) setLeaveTypesStatus("error");
      });
    return () => { active = false; };
  }, []);

  useEffect(() => { void load(); }, [load]);

  const rows = useMemo(() => report?.[tab] || [], [report, tab]);
  const exportData = () => {
    if (!report) return null;
    const columns: Record<ReportTab, { headers: string[]; rows: (string | number)[][] }> = {
      requests: {
        headers: ["الموظف", "الرقم الوظيفي", "نوع الإجازة", "من", "إلى", "الدقائق المطلوبة", "الحالة", "السبب"],
        rows: report.requests.map((row) => [row.employeeName || "", row.jobNumber || "", row.leaveTypeName || "", row.start_at || "", row.effective_end_at || row.end_at || "", Number(row.requested_minutes || 0), leaveRequestStatusLabel(row), row.reason || ""]),
      },
      balances: {
        headers: ["الموظف", "الرقم الوظيفي", "نوع الإجازة", "بداية الفترة", "نهاية الفترة", "الرصيد الافتتاحي", "المستحق", "المستهلك", "المعاد", "الرصيد الختامي"],
        rows: report.balances.map((row) => [row.employeeName || "", row.jobNumber || "", row.leaveTypeName || "", row.periodStart || "", row.periodEnd || "", Number(row.openingMinutes || 0), Number(row.accruedMinutes || 0), Number(row.consumedMinutes || 0), Number(row.restoredMinutes || 0), Number(row.closingMinutes || 0)]),
      },
      movements: {
        headers: ["الموظف", "الرقم الوظيفي", "نوع الإجازة", "نوع الحركة", "المقدار بالدقائق", "الرصيد بعدها", "التاريخ", "السبب", "المنفذ"],
        rows: report.movements.map((row) => [row.employeeName || "", row.jobNumber || "", row.leaveTypeName || "", row.eventType || "", Number(row.amountMinutes || 0), Number(row.balanceAfterMinutes || 0), row.occurredAt || "", row.reason || "", row.actorId || ""]),
      },
      permissions: {
        headers: ["الموظف", "الرقم الوظيفي", "معرف الطلب", "بداية الإذن", "نهاية الإذن", "المنطقة الزمنية", "القرار", "المراجع", "تاريخ المراجعة"],
        rows: report.permissions.map((row) => [row.employeeName || "", row.jobNumber || "", row.requestId || "", row.startAt || "", row.endAt || "", row.timezone || "", statusLabel(row.decision || "pending"), row.reviewerId || "", row.reviewedAt || ""]),
      },
    };
    return columns[tab];
  };

  const exportRows = () => {
    const data = exportData();
    if (!report || !data) return;
    downloadCSV(`HADIR-HR-${tab}-${report.period.from}-${report.period.to}.csv`, data.headers, data.rows);
  };

  const exportExcel = () => {
    const data = exportData();
    if (!report || !data) return;
    const values = [
      ["HADIR | تقارير الموارد البشرية"],
      ["الفترة", report.period.from, "إلى", report.period.to],
      [],
      data.headers,
      ...data.rows,
    ];
    const sheet = XLSX.utils.aoa_to_sheet(values);
    sheet["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: data.headers.length - 1 } }];
    autoFitColumns(sheet, [data.headers, ...data.rows], 12, 42);
    styleExcelTable(sheet, 3, 3 + data.rows.length, 0, data.headers.length - 1, 3);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, tabLabels[tab]);
    setExcelRtl(workbook, sheet);
    const bytes = XLSX.write(workbook, { bookType: "xlsx", type: "array", compression: true });
    const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `HADIR-HR-${tab}-${report.period.from}-${report.period.to}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const exportPdf = async () => {
    const data = exportData();
    if (!report || !data) return;
    const htmlReplacements: Record<string, string> = {
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    };
    const escapeHtml = (value: unknown) =>
      String(value ?? "").replace(/[&<>"']/g, (char) => htmlReplacements[char] || char);
    const tableHead = data.headers.map((value) => `<th>${escapeHtml(value)}</th>`).join("");
    const tableRows = data.rows.map((row) => `<tr>${row.map((value) => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`).join("");
    const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تقرير الموارد البشرية</title></head><body><h1>حاضر — ${escapeHtml(tabLabels[tab])}</h1><p>الفترة: ${escapeHtml(report.period.from)} – ${escapeHtml(report.period.to)}</p><table><thead><tr>${tableHead}</tr></thead><tbody>${tableRows}</tbody></table><footer>تاريخ الإنشاء: ${escapeHtml(report.generatedAt)}</footer></body></html>`;
    const css = `@page{size:A4 landscape;margin:12mm}body{font-family:Arial,sans-serif;direction:rtl;color:#172b3a;font-size:10px}h1{font-size:20px;margin-bottom:8px}table{width:100%;border-collapse:collapse;table-layout:auto}th,td{border:1px solid #cbd5e1;padding:6px;text-align:right;vertical-align:top;overflow-wrap:anywhere}th{background:#173f5f;color:#fff;font-weight:bold}tr:nth-child(even){background:#f4f7fa}footer{margin-top:12px;color:#526477;font-size:9px}`;
    const filename = `HADIR-HR-${tab}-${report.period.from}-${report.period.to}.pdf`;
    const blob = await generateProfessionalReportPdf(html, css, filename);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const summary = report?.summary;
  return (
    <ManagerLayout title="تقارير الموارد البشرية" subtitle="الأرصدة وحركات الإجازات والطلبات والأذونات ضمن نطاقك الإداري">
      <div className="space-y-5" dir="rtl">
        <Card>
          <CardContent className="flex flex-wrap items-end gap-3 p-4">
            <label className="grid gap-1 text-sm font-medium">من
              <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} className="h-10 rounded-md border bg-background px-3" />
            </label>
            <label className="grid gap-1 text-sm font-medium">إلى
              <input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} className="h-10 rounded-md border bg-background px-3" />
            </label>
            <label className="grid gap-1 text-sm font-medium">الموظف
              <select value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} className="h-10 min-w-48 rounded-md border bg-background px-3">
                <option value="">جميع الموظفين ضمن نطاقك</option>
                {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}{employee.jobNumber ? ` · ${employee.jobNumber}` : ""}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">نوع الإجازة
              <select value={leaveTypeId} onChange={(event) => setLeaveTypeId(event.target.value)} className="h-10 min-w-44 rounded-md border bg-background px-3">
                <option value="">جميع أنواع الإجازات</option>
                {leaveTypes.map((leaveType) => <option key={leaveType.id} value={leaveType.id}>{leaveType.name}</option>)}
              </select>
            </label>

            <Button onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`ml-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              تحديث التقرير
            </Button>
            <Button variant="outline" onClick={exportRows} disabled={!report || loading}>
              <Download className="ml-2 h-4 w-4" /> CSV
            </Button>
            <Button variant="outline" onClick={exportExcel} disabled={!report || loading}>
              <Download className="ml-2 h-4 w-4" /> Excel
            </Button>
            <Button variant="outline" onClick={() => void exportPdf().catch((cause) => setError(cause instanceof Error ? cause.message : "تعذر إنشاء PDF."))} disabled={!report || loading}>
              <Download className="ml-2 h-4 w-4" /> PDF
            </Button>
          </CardContent>
        </Card>

        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{error}</span>
          </div>
        )}

        {leaveTypesStatus === "ready" && leaveTypes.length === 0 && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4"
          >
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div className="space-y-1">
              <h2 className="font-bold">وحدة الإجازات غير مهيأة بعد</h2>
              <p className="text-sm text-muted-foreground">
                لا توجد أنواع إجازات مفعّلة في النظام؛ لذلك لن تظهر أنواع قابلة
                للاختيار ولن تُنشأ أرصدة إجازات حتى تُعرّف الإدارة الأنواع
                والاستحقاقات وسياسات الموافقة.
              </p>
              <p className="text-xs font-semibold text-amber-700">
                لم يتم إنشاء أنواع أو أرصدة افتراضية؛ إعدادها يحتاج سياسة موارد بشرية معتمدة.
              </p>
            </div>
          </div>
        )}
        {leaveTypesStatus === "error" && (
          <div
            role="alert"
            className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"
          >
            تعذر التحقق من إعداد أنواع الإجازات. أعد المحاولة قبل اعتبار الوحدة مهيأة.
          </div>
        )}

        {summary && (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              ["طلبات الإجازة", summary.requests],
              ["قيد المراجعة", summary.pending],
              ["الأرصدة الختامية", minutesLabel(summary.closingBalanceMinutes)],
              ["دقائق الأذونات المعتمدة", minutesLabel(summary.permissionMinutes)],
              ["الأذونات المعتمدة", summary.approvedPermissionIntervals],
              ["الأذونات قيد المراجعة", summary.pendingPermissionIntervals],
              ["الأذونات المرفوضة", summary.rejectedPermissionIntervals],
              ["المعتمد", summary.approved],
              ["مكتمل", summary.completed],
              ["عودة مبكرة", summary.earlyReturned],
              ["معاد للتعديل", summary.returnedForEdit],
              ["المرفوض", summary.rejected],
              ["المستحق", minutesLabel(summary.accruedMinutes)],
              ["المستهلك", minutesLabel(summary.consumedMinutes)],
            ].map(([label, value]) => (
              <Card key={String(label)}><CardContent className="p-4">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="mt-2 text-xl font-bold tabular-nums">{value}</p>
              </CardContent></Card>
            ))}
          </div>
        )}

        <Card>
          <CardHeader><CardTitle>تفاصيل التقرير</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(tabLabels) as ReportTab[]).map((key) => (
                <Button key={key} size="sm" variant={tab === key ? "default" : "outline"} onClick={() => setTab(key)}>
                  {tabLabels[key]}
                </Button>
              ))}
            </div>
            {report?.truncated && <p className="text-sm text-amber-700">تم بلوغ حد الصفوف؛ ضيّق الفترة الزمنية للحصول على نتائج كاملة.</p>}
            <div className="overflow-x-auto">
              {loading ? <p className="py-8 text-center text-sm text-muted-foreground">جارٍ تحميل التقرير…</p> :
                !report ? <p className="py-8 text-center text-sm text-muted-foreground">لا توجد بيانات لعرضها.</p> :
                rows.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">لا توجد سجلات في الفترة المحددة.</p> :
                <table className="w-full min-w-[760px] text-right text-sm">
                  <thead><tr className="border-b bg-muted/40">
                    {(tab === "requests" ? ["الموظف", "نوع الإجازة", "الفترة", "المدة", "الحالة", "السبب"] :
                      tab === "balances" ? ["الموظف", "نوع الإجازة", "الفترة", "الافتتاحي", "المستحق", "المستهلك", "المعاد", "الختامي"] :
                      tab === "movements" ? ["الموظف", "نوع الإجازة", "الحركة", "المقدار", "الرصيد بعدها", "التاريخ", "السبب"] :
                      ["الموظف", "الفترة", "المنطقة الزمنية", "القرار", "المراجع", "تاريخ المراجعة"]).map((label) => <th key={label} className="px-3 py-3 font-semibold">{label}</th>)}
                  </tr></thead>
                  <tbody>
                    {rows.map((row, index) => <tr key={String(row.id || row.requestId || index)} className="border-b last:border-0">
                      {tab === "requests" && <>
                        <td className="px-3 py-3">{row.employeeName || "—"}</td><td className="px-3 py-3">{row.leaveTypeName || "—"}</td>
                        <td className="px-3 py-3">{dateLabel(row.start_at)} – {dateLabel(row.effective_end_at || row.end_at)}</td><td className="px-3 py-3">{minutesLabel(row.requested_minutes)}</td><td className="px-3 py-3">{leaveRequestStatusLabel(row)}</td><td className="px-3 py-3">{row.reason || "—"}</td>
                      </>}
                      {tab === "balances" && <>
                        <td className="px-3 py-3">{row.employeeName || "—"}</td><td className="px-3 py-3">{row.leaveTypeName || "—"}</td><td className="px-3 py-3">{row.periodStart} – {row.periodEnd}</td>
                        <td className="px-3 py-3">{minutesLabel(row.openingMinutes)}</td><td className="px-3 py-3">{minutesLabel(row.accruedMinutes)}</td><td className="px-3 py-3">{minutesLabel(row.consumedMinutes)}</td><td className="px-3 py-3">{minutesLabel(row.restoredMinutes)}</td><td className="px-3 py-3 font-bold">{minutesLabel(row.closingMinutes)}</td>
                      </>}
                      {tab === "movements" && <>
                        <td className="px-3 py-3">{row.employeeName || "—"}</td><td className="px-3 py-3">{row.leaveTypeName || "—"}</td><td className="px-3 py-3">{row.eventType || "—"}</td><td className="px-3 py-3">{minutesLabel(Math.abs(Number(row.amountMinutes || 0)))}</td><td className="px-3 py-3">{minutesLabel(row.balanceAfterMinutes)}</td><td className="px-3 py-3">{dateLabel(row.occurredAt)}</td><td className="px-3 py-3">{row.reason || "—"}</td>
                      </>}
                      {tab === "permissions" && <>
                        <td className="px-3 py-3">{row.employeeName || "—"}</td><td className="px-3 py-3">{dateLabel(row.startAt)} – {dateLabel(row.endAt)}</td><td className="px-3 py-3">{row.timezone || "—"}</td><td className="px-3 py-3">{statusLabel(row.decision || "pending")}</td><td className="px-3 py-3">{row.reviewerId || "—"}</td><td className="px-3 py-3">{dateLabel(row.reviewedAt)}</td>
                      </>}
                    </tr>)}
                  </tbody>
                </table>}
            </div>
          </CardContent>
        </Card>
        {report?.truncated && (
          <div role="status" className="rounded-lg border border-amber-400/50 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
            تم بلوغ حد السجلات المعروضة لهذا التقرير؛ النتائج الحالية جزئية وليست إجمالي الفترة. ضيّق الفترة الزمنية أو حدّد الموظف أو نوع الإجازة للحصول على نتائج أدق.
          </div>
        )}
        {report && <p className="text-xs text-muted-foreground">تم إنشاء التقرير {dateLabel(report.generatedAt)} للفترة {report.period.from} – {report.period.to}. البيانات تُعرض وفق نطاق صلاحيات حسابك.</p>}
      </div>
    </ManagerLayout>
  );
}
