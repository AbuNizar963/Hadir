import { useCallback, useEffect, useMemo, useState } from "react";
import ManagerLayout from "@/components/layout/ManagerLayout";
import { AlertTriangle, RefreshCw, Save, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEFAULT_SYSTEM_TIME_ZONE, getSystemTimeZone } from "@/lib/systemTimezone";
import {
  createBackendEnterprisePolicy,
  createBackendOrganizationalReference,
  updateBackendOrganizationalReference,
  getBackendEnterprisePolicies,
  getBackendOrganizationalReference,
  type BackendEnterprisePolicy,
  type BackendOrganizationalReference,
} from "@/lib/backend";

const today = () => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: getSystemTimeZone(),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")}`;
};

type ReferenceEntity = "organization" | "branch" | "department";
type ReferenceItem = { id: string; name: string; code: string };

function ReferenceEditor({ entity, item, onUpdated }: {
  entity: ReferenceEntity;
  item: ReferenceItem;
  onUpdated: () => Promise<void>;
}) {
  const [name, setName] = useState(item.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await updateBackendOrganizationalReference(entity, item.id, { name: name.trim() });
      await onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر تعديل الاسم.");
    } finally {
      setBusy(false);
    }
  };
  const archive = async () => {
    if (!window.confirm("سيتم إيقاف العنصر دون حذف سجلاته. هل تريد المتابعة؟")) return;
    setBusy(true);
    setError("");
    try {
      await updateBackendOrganizationalReference(entity, item.id, { active: false });
      await onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذرت أرشفة العنصر.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border p-2">
      <div className="min-w-[150px] flex-1">
        <Input value={name} onChange={(event) => setName(event.target.value)} aria-label={`اسم ${item.name}`} />
        <p className="mt-1 text-xs text-muted-foreground">{item.code} · {item.id}</p>
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>
      <Button size="sm" variant="outline" onClick={() => void save()} disabled={busy || !name.trim() || name.trim() === item.name}>حفظ الاسم</Button>
      <Button size="sm" variant="destructive" onClick={() => void archive()} disabled={busy}>أرشفة</Button>
    </div>
  );
}

export default function ManagerAttendancePolicies() {
  const [refs, setRefs] = useState<BackendOrganizationalReference | null>(null);
  const [policies, setPolicies] = useState<BackendEnterprisePolicy[]>([]);
  const [organizationId, setOrganizationId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [version, setVersion] = useState(`policy-${today().replace(/-/g, "")}-v2`);
  const [effectiveFrom, setEffectiveFrom] = useState(today());
  const [effectiveTo, setEffectiveTo] = useState("");
  const [reason, setReason] = useState("");
  const [graceMinutes, setGraceMinutes] = useState(10);
  const [earlyLeaveGraceMinutes, setEarlyLeaveGraceMinutes] = useState(0);
  const [overtimeGraceMinutes, setOvertimeGraceMinutes] = useState(15);
  const [minimumOvertimeMinutes, setMinimumOvertimeMinutes] = useState(0);
  const [maximumOvertimeMinutes, setMaximumOvertimeMinutes] = useState(240);
  const [maxShiftMinutes, setMaxShiftMinutes] = useState(4320);
  const [absenceAfterMinutes, setAbsenceAfterMinutes] = useState(0);
  const [roundingMode, setRoundingMode] = useState<"NONE" | "NEAREST">("NONE");
  const [roundingStep, setRoundingStep] = useState(1);
  const [nightStart, setNightStart] = useState("22:00");
  const [nightEnd, setNightEnd] = useState("06:00");
  const [autoApprove, setAutoApprove] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [newEntityType, setNewEntityType] = useState<"organization" | "branch" | "department">("branch");
  const [newCode, setNewCode] = useState("");
  const [newName, setNewName] = useState("");
  const [newTimezone, setNewTimezone] = useState(DEFAULT_SYSTEM_TIME_ZONE);


  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [reference, policyResult] = await Promise.all([
        getBackendOrganizationalReference(),
        getBackendEnterprisePolicies(),
      ]);
      setRefs(reference);
      setPolicies(policyResult.policies || []);
      setOrganizationId((current) => current || reference.organizations[0]?.id || "");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر تحميل سياسات المؤسسة.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const branches = useMemo(
    () => (refs?.branches || []).filter((item) => item.organizationId === organizationId),
    [refs, organizationId],
  );
  const departments = useMemo(
    () => (refs?.departments || []).filter((item) =>
      item.organizationId === organizationId && (!branchId || !item.branchId || item.branchId === branchId)),
    [refs, organizationId, branchId],
  );


  const createReference = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const created = await createBackendOrganizationalReference({
        entity: newEntityType,
        code: newCode.trim(),
        name: newName.trim(),
        ...(newEntityType !== "organization" ? { organizationId } : {}),
        ...(newEntityType === "department" ? { branchId: branchId || null } : {}),
        ...(newEntityType === "organization" ? { timezone: newTimezone } : {}),
      });
      if (newEntityType === "organization") setOrganizationId(created.id);
      if (newEntityType === "branch") setBranchId(created.id);
      if (newEntityType === "department") setDepartmentId(created.id);
      setSuccess("تمت إضافة العنصر إلى الهيكل التنظيمي.");
      setNewCode("");
      setNewName("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذرت إضافة العنصر.");
    } finally {
      setSaving(false);
    }
  };


  const applyPolicyTemplate = (item: BackendEnterprisePolicy) => {
    const policy = item.policy;
    if (!policy) {
      setError("تعذر تحميل قيم هذه النسخة.");
      return;
    }
    setOrganizationId(item.organizationId);
    setBranchId(item.branchId || "");
    setDepartmentId(item.departmentId || "");
    setVersion(`policy-restore-${today().replace(/-/g, "")}-v${policies.length + 1}`);
    setEffectiveFrom(today());
    setEffectiveTo("");
    setReason(`استعادة إعدادات النسخة ${item.version} مع حفظها كنسخة جديدة`);
    setGraceMinutes(policy.graceMinutes);
    setEarlyLeaveGraceMinutes(policy.earlyLeaveGraceMinutes);
    setOvertimeGraceMinutes(policy.overtimeGraceMinutes);
    setMinimumOvertimeMinutes(policy.minimumOvertimeMinutes);
    setMaximumOvertimeMinutes(policy.maximumOvertimeMinutes);
    setMaxShiftMinutes(policy.maxShiftMinutes);
    setAbsenceAfterMinutes(policy.absenceAfterMinutes);
    setRoundingMode(policy.rounding.mode);
    setRoundingStep(policy.rounding.stepMinutes);
    setNightStart(policy.nightWindow.start);
    setNightEnd(policy.nightWindow.end);
    setAutoApprove(policy.autoApprove);
    setSuccess("تم تحميل النسخة كقالب. اضغط حفظ لإنشاء نسخة جديدة مؤرخة دون تعديل السجل التاريخي.");
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      await createBackendEnterprisePolicy({
        organizationId,
        branchId: branchId || null,
        departmentId: departmentId || null,
        version,
        effectiveFrom,
        effectiveTo: effectiveTo || null,
        reason,
        policy: {
          version,
          graceMinutes,
          earlyLeaveGraceMinutes,
          overtimeGraceMinutes,
          minimumOvertimeMinutes,
          maximumOvertimeMinutes,
          maxShiftMinutes,
          absenceAfterMinutes,
          rounding: { mode: roundingMode, stepMinutes: roundingStep },
          nightWindow: { start: nightStart, end: nightEnd },
          autoApprove,
        },
      });
      setSuccess("تم حفظ نسخة السياسة الجديدة، وإغلاق النسخة السابقة في اليوم السابق لتاريخ السريان عند الحاجة.");
      setVersion(`policy-${today().replace(/-/g, "")}-v${policies.length + 2}`);
      setReason("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر حفظ السياسة.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <ManagerLayout title="سياسات الحضور المؤسسية" subtitle="إدارة نسخ سياسات الحضور بسريان مؤرخ على مستوى المؤسسة أو الفرع أو القسم">
      <div className="space-y-5" dir="rtl">
        {error && <div role="alert" className="flex items-start gap-2 rounded-lg border border-border/70 bg-card p-3 text-sm text-destructive"><AlertTriangle className="mt-0.5 h-4 w-4" />{error}</div>}
        {success && <div role="status" className="rounded-lg border border-border/70 bg-card p-3 text-sm text-emerald-700 dark:text-emerald-300">{success}</div>}

        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5" /> إنشاء نسخة سياسة جديدة</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={save} className="space-y-5">
              <div className="grid gap-3 md:grid-cols-3">
                <div className="space-y-1"><Label>المؤسسة</Label><select required value={organizationId} onChange={(event) => { setOrganizationId(event.target.value); setBranchId(""); setDepartmentId(""); }} className="h-10 w-full rounded-md border bg-background px-3">{(refs?.organizations || []).map((item) => <option key={item.id} value={item.id}>{item.name} — {item.id}</option>)}</select></div>
                <div className="space-y-1"><Label>الفرع (اختياري)</Label><select value={branchId} onChange={(event) => { setBranchId(event.target.value); setDepartmentId(""); }} className="h-10 w-full rounded-md border bg-background px-3"><option value="">كل فروع المؤسسة</option>{branches.map((item) => <option key={item.id} value={item.id}>{item.name} — {item.id}</option>)}</select></div>
                <div className="space-y-1"><Label>القسم (اختياري)</Label><select value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} className="h-10 w-full rounded-md border bg-background px-3"><option value="">كل أقسام النطاق</option>{departments.map((item) => <option key={item.id} value={item.id}>{item.name} — {item.id}</option>)}</select></div>
                <div className="space-y-1"><Label>إصدار السياسة</Label><Input required value={version} onChange={(event) => setVersion(event.target.value)} maxLength={80} pattern="[A-Za-z0-9._-]{3,80}" /></div>
                <div className="space-y-1"><Label>تاريخ السريان</Label><Input required type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} /></div>
                <div className="space-y-1"><Label>تاريخ الانتهاء (اختياري)</Label><Input type="date" min={effectiveFrom} value={effectiveTo} onChange={(event) => setEffectiveTo(event.target.value)} /></div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  ["سماح التأخير بالدقائق", graceMinutes, setGraceMinutes],
                  ["سماح الانصراف المبكر", earlyLeaveGraceMinutes, setEarlyLeaveGraceMinutes],
                  ["سماح الإضافي", overtimeGraceMinutes, setOvertimeGraceMinutes],
                  ["أقل إضافي مستحق", minimumOvertimeMinutes, setMinimumOvertimeMinutes],
                  ["أقصى إضافي بالدقائق", maximumOvertimeMinutes, setMaximumOvertimeMinutes],
                  ["أقصى طول مناوبة", maxShiftMinutes, setMaxShiftMinutes],
                  ["دقائق الغياب بعد البداية", absenceAfterMinutes, setAbsenceAfterMinutes],
                  ["خطوة التقريب بالدقائق", roundingStep, setRoundingStep],
                ].map(([label, value, setter]) => <div key={String(label)} className="space-y-1"><Label>{label as string}</Label><Input type="number" min={0} value={value as number} onChange={(event) => (setter as (value: number) => void)(Number(event.target.value))} /></div>)}
                <div className="space-y-1"><Label>طريقة التقريب</Label><select value={roundingMode} onChange={(event) => setRoundingMode(event.target.value as "NONE" | "NEAREST")} className="h-10 w-full rounded-md border bg-background px-3"><option value="NONE">بدون تقريب</option><option value="NEAREST">الأقرب</option></select></div>
                <div className="space-y-1"><Label>بداية الفترة الليلية</Label><Input type="time" value={nightStart} onChange={(event) => setNightStart(event.target.value)} /></div>
                <div className="space-y-1"><Label>نهاية الفترة الليلية</Label><Input type="time" value={nightEnd} onChange={(event) => setNightEnd(event.target.value)} /></div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={autoApprove} onChange={(event) => setAutoApprove(event.target.checked)} /> السماح بالاعتماد الآلي عند استيفاء الشروط</label>
                <div className="min-w-[280px] flex-1 space-y-1"><Label>سبب إصدار/تعديل السياسة (إلزامي)</Label><Input required value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} placeholder="اذكر مبرر التغيير وأثره المتوقع" /></div>
                <Button type="submit" disabled={saving || loading || !organizationId}><Save className="ml-2 h-4 w-4" />{saving ? "جارٍ الحفظ…" : "حفظ نسخة السياسة"}</Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>إضافة عنصر إلى الهيكل التنظيمي</CardTitle></CardHeader>
          <CardContent>
            <form onSubmit={createReference} className="flex flex-wrap items-end gap-3">
              <div className="min-w-[180px] flex-1 space-y-1"><Label>نوع العنصر</Label><select value={newEntityType} onChange={(event) => setNewEntityType(event.target.value as "organization" | "branch" | "department")} className="h-10 w-full rounded-md border bg-background px-3"><option value="organization">مؤسسة</option><option value="branch">فرع</option><option value="department">قسم</option></select></div>
              {newEntityType !== "organization" && <div className="min-w-[220px] flex-1 space-y-1"><Label>المؤسسة</Label><select required value={organizationId} onChange={(event) => setOrganizationId(event.target.value)} className="h-10 w-full rounded-md border bg-background px-3">{(refs?.organizations || []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>}
              {newEntityType === "department" && <div className="min-w-[220px] flex-1 space-y-1"><Label>الفرع (اختياري)</Label><select value={branchId} onChange={(event) => setBranchId(event.target.value)} className="h-10 w-full rounded-md border bg-background px-3"><option value="">دون فرع محدد</option>{branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>}
              <div className="min-w-[150px] flex-1 space-y-1"><Label>الرمز</Label><Input required value={newCode} onChange={(event) => setNewCode(event.target.value)} maxLength={40} pattern="[A-Za-z0-9._-]{2,40}" /></div>
              <div className="min-w-[180px] flex-1 space-y-1"><Label>الاسم</Label><Input required value={newName} onChange={(event) => setNewName(event.target.value)} maxLength={120} /></div>
              {newEntityType === "organization" && <div className="min-w-[180px] flex-1 space-y-1"><Label>المنطقة الزمنية</Label><Input required value={newTimezone} onChange={(event) => setNewTimezone(event.target.value)} placeholder="Europe/Paris" /></div>}
              <Button type="submit" disabled={saving}><Save className="ml-2 h-4 w-4" /> إضافة</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>تعديل وأرشفة الهيكل التنظيمي</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <section className="space-y-2"><h3 className="text-sm font-semibold">المؤسسات</h3>{(refs?.organizations || []).map((item) => <ReferenceEditor key={item.id} entity="organization" item={item} onUpdated={load} />)}</section>
            <section className="space-y-2"><h3 className="text-sm font-semibold">الفروع</h3>{(refs?.branches || []).map((item) => <ReferenceEditor key={item.id} entity="branch" item={item} onUpdated={load} />)}</section>
            <section className="space-y-2"><h3 className="text-sm font-semibold">الأقسام</h3>{(refs?.departments || []).map((item) => <ReferenceEditor key={item.id} entity="department" item={item} onUpdated={load} />)}</section>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="flex items-center justify-between gap-3">سجل نسخ السياسات <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}><RefreshCw className="ml-2 h-4 w-4" /> تحديث</Button></CardTitle></CardHeader>
          <CardContent>
            {loading ? <p className="py-6 text-center text-sm text-muted-foreground">جارٍ التحميل…</p> : policies.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">لا توجد سياسات مسجلة.</p> :
              <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-right text-sm"><thead><tr className="border-b bg-muted/40">{["النطاق", "الإصدار", "السريان", "الانتهاء", "سماح التأخير", "الحد الأقصى للمناوبة", "استعادة"].map((item) => <th key={item} className="px-3 py-3">{item}</th>)}</tr></thead><tbody>{policies.map((item) => <tr key={item.id} className="border-b last:border-0"><td className="px-3 py-3">{item.organizationId}{item.branchId ? ` / ${item.branchId}` : ""}{item.departmentId ? ` / ${item.departmentId}` : ""}</td><td className="px-3 py-3 font-semibold">{item.version}</td><td className="px-3 py-3">{item.effectiveFrom}</td><td className="px-3 py-3">{item.effectiveTo || "مستمر"}</td><td className="px-3 py-3">{item.policy?.graceMinutes ?? "—"} دقيقة</td><td className="px-3 py-3">{item.policy?.maxShiftMinutes ?? "—"} دقيقة</td><td className="px-3 py-3"><Button size="sm" variant="outline" onClick={() => applyPolicyTemplate(item)} disabled={!item.policy}>استخدم كقالب</Button></td></tr>)}</tbody></table></div>}
          </CardContent>
        </Card>
        <p className="text-xs text-muted-foreground">تُطبّق السياسة الأكثر تخصيصاً حسب القسم ثم الفرع ثم المؤسسة، وتُختار النسخة وفق تاريخ المناوبة المحلي. إنشاء نسخة جديدة يغلق النسخة السابقة في اليوم السابق لتاريخ سريانها؛ ولا يغيّر التقييمات التاريخية المحفوظة تلقائياً.</p>
      </div>
    </ManagerLayout>
  );
}
