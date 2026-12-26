import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock3,
  RefreshCw,
  Server,
  Smartphone,
  Trash2,
} from "lucide-react";
import { backendEnabled, getBackendDiagnosticIncidents, type BackendDiagnosticIncident } from "@/lib/backend";
import { clearDiagnostics, getDiagnostics, type DiagnosticEntry } from "@/lib/systemDiagnostics";
import { getSystemTimeZone } from "@/lib/systemTimezone";

type SourceFilter = "all" | "server" | "device";
type LevelFilter = "all" | "error" | "warning" | "info";

function formatTime(value?: string) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString("ar-SY", { timeZone: getSystemTimeZone(), dateStyle: "medium", timeStyle: "short" });
}

function levelLabel(level: string) {
  if (level === "error") return "خطأ";
  if (level === "warning") return "تحذير";
  return "معلومات";
}

function LevelIcon({ level }: { level: string }) {
  if (level === "error") return <AlertCircle className="h-4 w-4 text-destructive" aria-hidden="true" />;
  if (level === "warning") return <AlertTriangle className="h-4 w-4 text-amber-500" aria-hidden="true" />;
  return <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-hidden="true" />;
}

function Metric({ label, value, icon }: { label: string; value: number; icon: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border/70 bg-background p-3">
      <div className="flex items-center justify-between gap-2 text-muted-foreground">{icon}<span className="text-[11px]">{label}</span></div>
      <div className="mt-2 text-2xl font-black tabular-nums">{value}</div>
    </div>
  );
}

export default function SystemDiagnosticsPanel() {
  const [remote, setRemote] = useState<BackendDiagnosticIncident[]>([]);
  const [local, setLocal] = useState<DiagnosticEntry[]>(() => getDiagnostics());
  const [loading, setLoading] = useState(false);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [source, setSource] = useState<SourceFilter>("all");
  const [level, setLevel] = useState<LevelFilter>("all");
  const [query, setQuery] = useState("");

  const refresh = useCallback(async () => {
    setLocal(getDiagnostics());
    if (!backendEnabled) return;
    setLoading(true);
    setRemoteError(null);
    try {
      const incidents = await getBackendDiagnosticIncidents();
      setRemote(Array.isArray(incidents) ? incidents : []);
    } catch (error) {
      setRemoteError(error instanceof Error ? error.message : "تعذر تحميل حوادث الخادم.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const errorCount = remote.filter((item) => item.level === "error").length + local.filter((item) => item.level === "error").length;
  const warningCount = remote.filter((item) => item.level === "warning").length + local.filter((item) => item.level === "warning").length;
  const totalCount = (source === "device" ? local.length : source === "server" ? remote.length : local.length + remote.length);

  const filteredRemote = useMemo(() => remote.filter((item) => {
    if (level !== "all" && item.level !== level) return false;
    const haystack = [item.code, item.phase, item.operation, item.route, item.status].join(" ").toLowerCase();
    return haystack.includes(query.trim().toLowerCase());
  }), [remote, level, query]);

  const filteredLocal = useMemo(() => local.filter((item) => {
    if (level !== "all" && item.level !== level) return false;
    const haystack = [item.code, item.message, item.operation, item.route, item.page].join(" ").toLowerCase();
    return haystack.includes(query.trim().toLowerCase());
  }), [local, level, query]);

  const clearLocal = () => {
    if (!window.confirm("سيتم مسح سجل التشخيص المحلي من هذا الجهاز فقط. لن تتأثر حوادث الخادم أو بيانات الموظفين. هل تريد المتابعة؟")) return;
    clearDiagnostics();
    setLocal([]);
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-border/70 bg-card">
      <header className="border-b border-border/60 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary"><Activity className="h-5 w-5" /></span>
            <div>
              <div className="text-[10px] font-bold tracking-wide text-primary mono">SYSTEM HEALTH · DIAGNOSTICS</div>
              <h2 className="mt-1 text-base font-extrabold">مركز تشخيص النظام</h2>
              <p className="mt-1 text-xs text-muted-foreground">متابعة الحوادث المركزية وسجل المتصفح مع إبقاء المصدرين منفصلين.</p>
            </div>
          </div>
          <button type="button" onClick={() => void refresh()} disabled={loading} className="btn-secondary inline-flex min-h-9 items-center gap-2 rounded-lg px-3 text-xs font-bold disabled:opacity-60">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> تحديث السجلات
          </button>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2">
          <Metric label="إجمالي السجلات" value={totalCount} icon={<Activity className="h-4 w-4" />} />
          <Metric label="الأخطاء" value={errorCount} icon={<AlertCircle className="h-4 w-4" />} />
          <Metric label="التحذيرات" value={warningCount} icon={<AlertTriangle className="h-4 w-4" />} />
        </div>
      </header>

      <div className="space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap gap-2" role="group" aria-label="مصدر سجلات التشخيص">
          {([
            ["all", "الكل"],
            ["server", "حوادث الخادم"],
            ["device", "سجل هذا الجهاز"],
          ] as Array<[SourceFilter, string]>).map(([value, label]) => (
            <button key={value} type="button" onClick={() => setSource(value)} aria-pressed={source === value}
              className={`min-h-9 rounded-lg border px-3 text-xs font-bold transition-colors ${source === value ? "border-primary/50 bg-primary/10 text-primary" : "border-border bg-background text-muted-foreground hover:bg-muted"}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px]">
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ابحث برمز الخطأ أو العملية أو المسار…" aria-label="البحث في سجلات التشخيص" className="min-h-10 rounded-lg border border-border bg-background px-3 text-sm" />
          <select value={level} onChange={(event) => setLevel(event.target.value as LevelFilter)} aria-label="تصفية مستوى الخطورة" className="min-h-10 rounded-lg border border-border bg-background px-3 text-sm">
            <option value="all">كل مستويات الخطورة</option>
            <option value="error">الأخطاء</option>
            <option value="warning">التحذيرات</option>
            <option value="info">المعلومات</option>
          </select>
        </div>

        {source !== "device" && (
          <section className="space-y-2" aria-label="حوادث الخادم">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-bold"><Server className="h-4 w-4 text-primary" /> حوادث الخادم</h3>
              <span className="text-[11px] text-muted-foreground">{filteredRemote.length} حادثة</span>
            </div>
            {!backendEnabled ? (
              <p className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">الاتصال بالخادم غير مفعّل في هذه البيئة؛ سجل الجهاز متاح أدناه.</p>
            ) : remoteError ? (
              <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive" role="alert">{remoteError}</div>
            ) : loading && remote.length === 0 ? (
              <div className="rounded-xl border border-border p-4 text-xs text-muted-foreground">جارٍ تحميل حوادث الخادم…</div>
            ) : filteredRemote.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">لا توجد حوادث مطابقة للفلاتر الحالية.</div>
            ) : filteredRemote.map((item, index) => (
              <details key={`${item.code}-${item.firstSeen}-${index}`} className="group rounded-xl border border-border/70 bg-background">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-0.5"><LevelIcon level={item.level} /></span>
                    <span className="min-w-0">
                      <span className="block break-all text-sm font-bold">{item.code}</span>
                      <span className="mt-1 block text-[11px] text-muted-foreground">{formatTime(item.lastSeen)} · {item.count || 1} مرة · {item.status === "open" ? "مفتوحة" : item.status || "غير محددة"}</span>
                    </span>
                  </div>
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
                </summary>
                <div className="grid gap-2 border-t border-border/60 p-3 text-xs sm:grid-cols-2">
                  <div><span className="text-muted-foreground">المرحلة:</span> {item.phase || "—"}</div>
                  <div><span className="text-muted-foreground">العملية:</span> <bdi>{item.operation || "—"}</bdi></div>
                  <div><span className="text-muted-foreground">المسار:</span> <bdi>{item.route || "—"}</bdi></div>
                  <div><span className="text-muted-foreground">أول ظهور:</span> {formatTime(item.firstSeen)}</div>
                  <div><span className="text-muted-foreground">آخر ظهور:</span> {formatTime(item.lastSeen)}</div>
                  <div><span className="text-muted-foreground">رمز الطلب:</span> <bdi>{item.requestId || "—"}</bdi></div>
                </div>
              </details>
            ))}
          </section>
        )}

        {source !== "server" && (
          <section className="space-y-2" aria-label="سجل هذا الجهاز">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-bold"><Smartphone className="h-4 w-4 text-primary" /> سجل هذا الجهاز</h3>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-muted-foreground">{filteredLocal.length} سجل</span>
                <button type="button" onClick={clearLocal} disabled={local.length === 0} className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-border px-2 text-[11px] font-bold text-muted-foreground hover:bg-muted disabled:opacity-40"><Trash2 className="h-3.5 w-3.5" /> مسح المحلي</button>
              </div>
            </div>
            {filteredLocal.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">لا توجد سجلات محلية مطابقة للفلاتر الحالية.</div>
            ) : filteredLocal.map((item) => (
              <details key={item.id} className="group rounded-xl border border-border/70 bg-background">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-0.5"><LevelIcon level={item.level} /></span>
                    <span className="min-w-0">
                      <span className="block break-all text-sm font-bold">{item.code}</span>
                      <span className="mt-1 block text-[11px] text-muted-foreground">{formatTime(item.lastSeen || item.timestamp)} · {item.count || 1} مرة · {levelLabel(item.level)}</span>
                      <span className="mt-1 block break-words text-xs text-muted-foreground">{item.message}</span>
                    </span>
                  </div>
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
                </summary>
                <div className="grid gap-2 border-t border-border/60 p-3 text-xs sm:grid-cols-2">
                  <div><span className="text-muted-foreground">العملية:</span> <bdi>{item.operation || "—"}</bdi></div>
                  <div><span className="text-muted-foreground">المسار:</span> <bdi>{item.route || item.page || "—"}</bdi></div>
                  <div><span className="text-muted-foreground">أول ظهور:</span> {formatTime(item.firstSeen || item.timestamp)}</div>
                  <div><span className="text-muted-foreground">آخر ظهور:</span> {formatTime(item.lastSeen || item.timestamp)}</div>
                  <div><span className="text-muted-foreground">رمز الطلب:</span> <bdi>{item.lastRequestId || item.requestId || "—"}</bdi></div>
                  <div><span className="text-muted-foreground">النتيجة:</span> {item.outcome || "—"}</div>
                  {item.errorMessage && <div className="sm:col-span-2 break-words"><span className="text-muted-foreground">تفاصيل الخطأ:</span> {item.errorMessage}</div>}
                </div>
              </details>
            ))}
          </section>
        )}
        <p className="flex items-start gap-2 border-t border-border/60 pt-3 text-[11px] leading-5 text-muted-foreground"><Clock3 className="mt-0.5 h-4 w-4 shrink-0" /> حوادث الخادم محفوظة مركزياً ولا يؤدي مسح السجل المحلي إلى حذفها أو تعديلها.</p>
      </div>
    </section>
  );
}
