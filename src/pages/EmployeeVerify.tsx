import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { BadgeCheck, Building2, CircleAlert, LoaderCircle } from "lucide-react";

const API_URL = String(
  import.meta.env.VITE_API_URL || "https://hadir-api.abunizar963.workers.dev",
).trim().replace(/\/$/, "");

type Verification = {
  verified: boolean;
  employee?: {
    name: string;
    jobNumber: string;
    status: "active" | "inactive";
    department: string | null;
  };
};

export default function EmployeeVerify() {
  const { employeeId = "" } = useParams();
  const [result, setResult] = useState<Verification | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const verify = async () => {
      if (!employeeId) {
        setError("رابط التحقق غير مكتمل.");
        return;
      }
      try {
        const response = await fetch(
          `${API_URL}/api/public/employees/${encodeURIComponent(employeeId)}/verification`,
          { method: "GET", cache: "no-store", signal: controller.signal },
        );
        const data = (await response.json().catch(() => ({}))) as Verification;
        if (!response.ok || !data.verified || !data.employee) {
          if (active) setError("تعذر العثور على سجل موظف مطابق لهذا الرمز.");
          return;
        }
        if (active) setResult(data);
      } catch (cause) {
        if (active && !(cause instanceof DOMException && cause.name === "AbortError"))
          setError("تعذر الاتصال بخدمة التحقق. حاول مرة أخرى لاحقًا.");
      }
    };

    void verify();
    return () => {
      active = false;
      controller.abort();
    };
  }, [employeeId]);

  return (
    <main dir="rtl" className="min-h-screen grid place-items-center bg-background px-4 py-10">
      <section className="w-full max-w-lg rounded-3xl border border-border bg-card p-7 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary">
            <Building2 className="h-6 w-6" />
          </div>
          <div>
            <div className="text-xs text-muted-foreground">حاضر · التحقق من بطاقة الموظف</div>
            <h1 className="text-xl font-black">بطاقة الموظف الرقمية</h1>
          </div>
        </div>

        {result?.employee ? (
          <div className="mt-7 space-y-5">
            <div className="flex items-center gap-2 rounded-2xl border border-primary/25 bg-primary/5 p-4 text-primary">
              <BadgeCheck className="h-6 w-6 shrink-0" />
              <div>
                <div className="font-extrabold">تم العثور على سجل الموظف</div>
                <div className="text-xs opacity-80">البيانات التالية مطابقة لسجل حاضر الحالي.</div>
              </div>
            </div>
            <div className="rounded-2xl border border-border p-5">
              <div className="text-xs text-muted-foreground">اسم الموظف</div>
              <div className="mt-1 text-2xl font-black">{result.employee.name}</div>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <div>
                  <div className="text-xs text-muted-foreground">الرقم الوظيفي</div>
                  <div className="mt-1 font-bold">{result.employee.jobNumber || "—"}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">حالة الحساب</div>
                  <div className="mt-1 font-bold">{result.employee.status === "active" ? "نشط" : "غير نشط"}</div>
                </div>
                {result.employee.department && (
                  <div className="col-span-2">
                    <div className="text-xs text-muted-foreground">القسم</div>
                    <div className="mt-1 font-bold">{result.employee.department}</div>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : error ? (
          <div className="mt-7 rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
            <div className="flex items-center gap-2 font-bold text-destructive">
              <CircleAlert className="h-5 w-5" />
              لم يكتمل التحقق
            </div>
            <p className="mt-2 text-muted-foreground">{error}</p>
          </div>
        ) : (
          <div className="mt-8 flex items-center justify-center gap-3 py-8 text-sm text-muted-foreground" role="status">
            <LoaderCircle className="h-5 w-5 animate-spin" />
            جارٍ التحقق من البطاقة…
          </div>
        )}

        <Link to="/" className="btn-secondary mt-6 inline-flex w-full justify-center">
          العودة إلى حاضر
        </Link>
      </section>
    </main>
  );
}
