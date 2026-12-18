import { getBackendApiUrl } from "@/lib/apiUrl";
import { useCallback, useEffect, useMemo, useState } from "react";
import ManagerLayout from "@/components/layout/ManagerLayout";

type Employee = {
  id: string;
  jobNumber: string;
  name: string;
  status: string;
  scheduleType: string;
  rotationStartDate?: string | null;
  rotationDaysOn?: number | null;
  rotationDaysOff?: number | null;
  workStartTime?: string | null;
  workEndTime?: string | null;
  workDays?: number[];
  isVip: boolean;
  autoCheckIn: boolean;
  autoCheckOut: boolean;
};

type WorkforcePayload = {
  employees?: Employee[];
  pagination?: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
};

const API = getBackendApiUrl();

const token = () => localStorage.getItem("hadir.api.token.admin") || "";

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");

  const authToken = token();
  if (authToken) {
    headers.set("authorization", `Bearer ${authToken}`);
  }

  const response = await fetch(`${API}${path}`, {
    ...init,
    headers,
    credentials: "include",
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      String((data as { error?: unknown }).error || "تعذر تنفيذ العملية"),
    );
  }

  return data as T;
}

async function loadEmployees(page: number): Promise<WorkforcePayload> {
  return call<WorkforcePayload>(
    `/api/workforce/live?page=${page}&pageSize=20`,
  );
}

function schedule(employee: Employee): string {
  if (employee.scheduleType === "ROTATION") {
    return `${employee.rotationDaysOn || 0} عمل / ${employee.rotationDaysOff || 0} راحة`;
  }

  return `${employee.workStartTime || "--:--"} → ${employee.workEndTime || "--:--"}`;
}

export default function ManagerWorkforceControls() {
  const [rows, setRows] = useState<Employee[]>([]);
  const [role, setRole] = useState("manager");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<WorkforcePayload["pagination"]>();

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const payload = await loadEmployees(page);
      setRows(Array.isArray(payload.employees) ? payload.employees : []);
      setPagination(payload.pagination);
      setError("");
    } catch (error) {
      setError(error instanceof Error ? error.message : "تعذر تحميل التحكم");
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    try {
      const session = JSON.parse(
        localStorage.getItem("hadir.manager_session") || "null",
      );
      if (session?.role) {
        setRole(String(session.role));
      }
    } catch {
      // The server remains the final authority for permissions.
    }

    void load();
  }, [load]);

  const owner = role === "owner";
  const active = useMemo(
    () => rows.filter((employee) => employee.status === "active"),
    [rows],
  );
  const totalPages = pagination?.totalPages || 0;

  const update = async (
    id: string,
    body: Partial<Pick<Employee, "isVip" | "autoCheckIn" | "autoCheckOut">>,
  ) => {
    try {
      setBusy(id);
      const updated = await call<{ ok: boolean; employee: Employee }>(
        "/api/workforce/live",
        {
          method: "PATCH",
          body: JSON.stringify({ employeeId: id, ...body }),
        },
      );

      if (updated?.employee) {
        setRows((current) =>
          current.map((employee) =>
            employee.id === id
              ? {
                  ...employee,
                  isVip: Boolean(updated.employee.isVip),
                  autoCheckIn: Boolean(updated.employee.autoCheckIn),
                  autoCheckOut: Boolean(updated.employee.autoCheckOut),
                }
              : employee,
          ),
        );
      } else {
        await load();
      }

      setError("");
    } catch (error) {
      setError(error instanceof Error ? error.message : "تعذر الحفظ");
      await load();
    } finally {
      setBusy(null);
    }
  };

  const direct = async (id: string, type: "check-in" | "check-out") => {
    try {
      setBusy(`${id}:${type}`);
      await call("/api/workforce/live", {
        method: "POST",
        body: JSON.stringify({ employeeId: id, type }),
      });
      await load();
      setError("");
    } catch (error) {
      setError(error instanceof Error ? error.message : "تعذر تنفيذ العملية");
    } finally {
      setBusy(null);
    }
  };

  return (
    <ManagerLayout
      title="التحكم المتقدم"
      subtitle="VIP والمناوبات والتحضير والانصراف والتلقائي — صلاحيات الخادم هي المرجع النهائي."
    >
      <div className="space-y-5">
        <section className="hud-card border-primary/25 bg-primary/[.025] p-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="mono text-xs font-bold text-primary">
                WORKFORCE CONTROL
              </div>
              <h1 className="mt-1 text-xl font-black">
                دورة المناوبة والتحضير الذكي
              </h1>
              <p className="mt-1 text-xs leading-6 text-muted-foreground">
                {owner
                  ? "أنت المالك: يمكنك تغيير VIP والتلقائي وتنفيذ الإجراءات المباشرة."
                  : "للقراءة والمراقبة فقط. التحضير والانصراف والتلقائي محجوزة للمالك."}
              </p>
            </div>
            <div className="rounded-xl border border-border/60 px-3 py-2 text-xs">
              <b>{pagination?.total ?? active.length}</b> موظف في الدليل
            </div>
          </div>
        </section>

        {error && (
          <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {loading ? (
          <div className="hud-card p-6 text-sm text-muted-foreground">
            جارٍ تحميل الموظفين…
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {active.map((employee) => (
              <article
                key={employee.id}
                className="rounded-2xl border border-border/70 bg-card/60 p-4 shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-sm font-black">{employee.name}</div>
                    <div className="mono mt-1 text-[11px] text-muted-foreground">
                      {employee.jobNumber}
                    </div>
                  </div>
                  {employee.isVip && (
                    <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-1 text-[10px] font-black text-amber-500">
                      ★ VIP
                    </span>
                  )}
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-xl border border-border/60 p-2">
                    <span className="text-muted-foreground">المناوبة</span>
                    <div className="mt-1 font-bold">{schedule(employee)}</div>
                  </div>
                  <div className="rounded-xl border border-border/60 p-2">
                    <span className="text-muted-foreground">النوع</span>
                    <div className="mt-1 font-bold">
                      {employee.scheduleType === "ROTATION"
                        ? "تناوبي"
                        : "إداري"}
                    </div>
                  </div>
                </div>

                <div className="mt-3 space-y-2 text-xs">
                  <label className="flex items-center justify-between gap-2 rounded-xl border border-border/60 p-2.5">
                    <span>VIP</span>
                    <input
                      type="checkbox"
                      checked={Boolean(employee.isVip)}
                      disabled={!owner || busy === employee.id}
                      onChange={(event) =>
                        void update(employee.id, {
                          isVip: event.target.checked,
                        })
                      }
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 rounded-xl border border-border/60 p-2.5">
                    <span>التحضير التلقائي</span>
                    <input
                      type="checkbox"
                      checked={Boolean(employee.autoCheckIn)}
                      disabled={!owner || busy === employee.id}
                      onChange={(event) =>
                        void update(employee.id, {
                          autoCheckIn: event.target.checked,
                        })
                      }
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 rounded-xl border border-border/60 p-2.5">
                    <span>الانصراف التلقائي</span>
                    <input
                      type="checkbox"
                      checked={Boolean(employee.autoCheckOut)}
                      disabled={!owner || busy === employee.id}
                      onChange={(event) =>
                        void update(employee.id, {
                          autoCheckOut: event.target.checked,
                        })
                      }
                    />
                  </label>
                </div>

                {owner && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      className="btn-primary text-[11px]"
                      disabled={busy === `${employee.id}:check-in`}
                      onClick={() => void direct(employee.id, "check-in")}
                    >
                      تحضير مباشر
                    </button>
                    <button
                      className="btn-secondary text-[11px]"
                      disabled={busy === `${employee.id}:check-out`}
                      onClick={() => void direct(employee.id, "check-out")}
                    >
                      انصراف مباشر
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
        {pagination && (
          <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <button
              className="btn-secondary"
              disabled={loading || page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              السابق
            </button>
            <span>
              صفحة {pagination.page} من {totalPages || 1} · {active.length} فعال في الصفحة
            </span>
            <button
              className="btn-secondary"
              disabled={loading || page >= totalPages}
              onClick={() => setPage((current) => current + 1)}
            >
              التالي
            </button>
          </div>
        )}
      </div>
    </ManagerLayout>
  );
}
