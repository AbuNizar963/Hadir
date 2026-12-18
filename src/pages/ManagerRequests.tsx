import { getBackendApiUrl } from "@/lib/apiUrl";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import ManagerLayout from "@/components/layout/ManagerLayout";
import LoadFailureNotice from "@/components/LoadFailureNotice";
import {
  getBackendAdmins,
  getBackendHrLeaveRequests,
  getBackendHrLeaveAttachments,
  downloadBackendHrLeaveAttachment,
  getBackendRequests,
  reviewBackendHrLeaveRequest,
  updateBackendRequest,
  manageBackendHrLeaveApproval,
  updateBackendHrLeaveLifecycle,
} from "@/lib/backend";
import type { HrLeaveAttachment } from "@/lib/backend";
import {
  getNotifications,
  markAsRead as markNotificationAsRead,
  syncNotificationsFromD1,
} from "@/lib/notifications";

const API_URL = getBackendApiUrl();

const typeLabel = (type: string) => {
  switch (type) {
    case "permission":
      return "استئذان";
    case "leave":
      return "إجازة";
    case "hr-leave":
      return "إجازة مؤسسية";
    case "device-rebind":
      return "فك ربط الهاتف";
    default:
      return "انصراف";
  }
};

const statusLabel = (status: string) => {
  switch (status) {
    case "pending":
      return "قيد المراجعة";
    case "approved":
      return "موافق عليه";
    case "rejected":
      return "مرفوض";
    case "confirmed":
      return "تم التأكيد";
    case "completed":
      return "انتهت الإجازة";
    case "returned-early":
      return "عاد مبكرًا";
    case "returned-for-edit":
      return "معاد للتعديل";
    default:
      return status;
  }
};

async function getDeviceRebindRequests() {
  const token = localStorage.getItem("hadir.api.token.admin") || "";
  const response = await fetch(`${API_URL}/api/device-rebind-requests`, {
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    credentials: "include",
    cache: "no-store",
  });
  const data = await response.json().catch(() => []);

  if (!response.ok) {
    throw new Error(
      String(
        (data as { error?: unknown })?.error ||
          "تعذر تحميل طلبات فك ربط الهاتف",
      ),
    );
  }

  return (Array.isArray(data) ? data : []).map((row: any) => ({
    id: String(row.id),
    type: "device-rebind",
    employeeName: String(row.employee_name ?? row.employeeName ?? ""),
    jobNumber: String(row.job_number ?? row.jobNumber ?? ""),
    reason: row.reason || "يريد الموظف إعادة ربط حسابه بهاتف جديد",
    deviceLabel: row.device_label ?? row.deviceLabel ?? null,
    deviceId: row.device_id ?? row.deviceId ?? null,
    status: String(row.status || "pending"),
    createdAt: String(
      row.created_at ?? row.createdAt ?? new Date().toISOString(),
    ),
  }));
}

async function reviewDeviceRebind(id: string, status: "approved" | "rejected") {
  const token = localStorage.getItem("hadir.api.token.admin") || "";
  const response = await fetch(`${API_URL}/api/device-rebind-requests`, {
    method: "PATCH",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    credentials: "include",
    cache: "no-store",
    body: JSON.stringify({ id, status }),
  });
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      String(
        (data as { error?: unknown })?.error || "تعذر تحديث طلب فك ربط الهاتف",
      ),
    );
  }
}

async function markRelatedRequestNotificationsRead(request: any) {
  if (!request?.employeeName) return;

  await syncNotificationsFromD1();

  const employeeName = String(request.employeeName).trim();
  const requestLabel = typeLabel(String(request.type || ""));
  const matchingIds = getNotifications()
    .filter((notification) => {
      if (notification.read) return false;

      if (!notification.body.includes(employeeName)) return false;

      if (request.type === "device-rebind") {
        return notification.title === "طلب إعادة ربط هاتف";
      }

      return (
        notification.title === "طلب موظف جديد" &&
        notification.body.includes(requestLabel)
      );
    })
    .map((notification) => notification.id)
    .filter(Boolean);

  await Promise.allSettled(matchingIds.map((id) => markNotificationAsRead(id)));
}

export default function ManagerRequests() {
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const loadingRef = useRef(false);
  const queuedRef = useRef(false);

  const load = async (initial = false) => {
    if (loadingRef.current) {
      queuedRef.current = true;
      return;
    }

    loadingRef.current = true;
    queuedRef.current = false;
    setRefreshing(true);
    setLoadError("");

    try {
      setError("");
      const [legacyRows, rebindRows, hrLeaveRows] = await Promise.all([
        getBackendRequests("admin"),
        getDeviceRebindRequests(),
        getBackendHrLeaveRequests(undefined, "admin"),
      ]);
      const normalizedHrLeaves = (Array.isArray(hrLeaveRows) ? hrLeaveRows : []).map((row: any) => ({
        id: String(row.id),
        type: "hr-leave",
        employeeName: String(row.employee_name ?? row.employeeName ?? row.employee_id ?? ""),
        jobNumber: String(row.job_number ?? row.jobNumber ?? ""),
        reason: String(row.reason || "بدون سبب"),
        status: row.completed_at
          ? "completed"
          : String(row.status || "pending") === "returned"
            ? row.actual_return_at
              ? "returned-early"
              : "returned-for-edit"
            : String(row.status || "pending"),
        createdAt: String(row.created_at || new Date().toISOString()),
        startAt: row.start_at,
        endAt: row.end_at,
        actualReturnAt: row.actual_return_at,
        completedAt: row.completed_at,
        leaveTypeId: row.leave_type_id,
      }));
      const next = [
        ...(Array.isArray(legacyRows) ? legacyRows : []),
        ...rebindRows,
        ...normalizedHrLeaves,
      ];

      next.sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );

      setRequests((previous) =>
        JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
      );
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "تعذر تحميل الطلبات");
    } finally {
      loadingRef.current = false;
      setRefreshing(false);
      if (initial) setLoading(false);

      if (queuedRef.current) {
        queuedRef.current = false;
        window.setTimeout(() => void load(false), 0);
      }
    }
  };

  useEffect(() => {
    void load(true);

    let refreshTimer: number | null = null;

    const scheduleRefresh = () => {
      if (document.visibilityState !== "visible") return;

      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer);
      }

      refreshTimer = window.setTimeout(() => {
        refreshTimer = null;
        void load(false);
      }, 250);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void load(false);
      }
    };

    window.addEventListener("hadir:cloud-data-changed", scheduleRefresh);
    window.addEventListener("hadir:d1-view-changed", scheduleRefresh);
    window.addEventListener("hadir:notifications-changed", scheduleRefresh);
    window.addEventListener("focus", scheduleRefresh);
    window.addEventListener("online", scheduleRefresh);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer);
      }

      window.removeEventListener("hadir:cloud-data-changed", scheduleRefresh);
      window.removeEventListener("hadir:d1-view-changed", scheduleRefresh);
      window.removeEventListener(
        "hadir:notifications-changed",
        scheduleRefresh,
      );
      window.removeEventListener("focus", scheduleRefresh);
      window.removeEventListener("online", scheduleRefresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // The timer and event listeners intentionally use the initial load closure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pending = useMemo(
    () => requests.filter((request) => request.status === "pending"),
    [requests],
  );
  const history = useMemo(
    () => requests.filter((request) => request.status !== "pending"),
    [requests],
  );

  const review = async (
    id: string,
    status: "approved" | "rejected",
    type?: string,
  ) => {
    setBusy(id);

    try {
      const request = requests.find(
        (item) => String(item.id) === String(id) && item.type === type,
      );

      if (type === "device-rebind") {
        await reviewDeviceRebind(id, status);
      } else if (type === "hr-leave") {
        await reviewBackendHrLeaveRequest(id, status);
      } else {
        await updateBackendRequest(id, status);
      }

      if (request) {
        await markRelatedRequestNotificationsRead(request);
      }

      await load(false);
      window.dispatchEvent(new Event("hadir:manager-requests-changed"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر تحديث الطلب");
    } finally {
      setBusy(null);
    }
  };

  const manageApproval = async (
    request: any,
    action: "delegate" | "escalate" | "return_for_edit" | "cancel_delegation",
  ) => {
    if (request.type !== "hr-leave" || busy) return;
    const reason = window.prompt(
      action === "delegate"
        ? "اذكر سبب تفويض الموافقة:"
        : action === "escalate"
          ? "اذكر سبب تصعيد الطلب إلى المالك:"
          : action === "cancel_delegation"
            ? "اذكر سبب إلغاء التفويض الحالي:"
            : "اذكر سبب إعادة الطلب للموظف للتعديل:",
    )?.trim();
    if (!reason) return;
    const input: {
      action: "delegate" | "escalate" | "return_for_edit" | "cancel_delegation";
      reason: string;
      toApproverId?: string;
      startsAt?: string;
      endsAt?: string;
      toRole?: "owner";
    } = { action, reason };
    if (action === "delegate") {
      let admins: Awaited<ReturnType<typeof getBackendAdmins>>;
      try {
        admins = await getBackendAdmins();
      } catch (error) {
        setError(
          error instanceof Error
            ? error.message
            : "تعذر تحميل قائمة المديرين للتفويض.",
        );
        return;
      }

      const candidates = admins.filter(
        (admin) => admin.active && admin.role === "manager",
      );
      if (!candidates.length) {
        setError("لا يوجد مدير نشط متاح للتفويض.");
        return;
      }
      const choices = candidates
        .map(
          (admin) =>
            `${admin.id} — ${admin.name} (${admin.username})`,
        )
        .join("\n");
      const toApproverId = window
        .prompt(`اختر رقم حساب المدير من القائمة:\n${choices}`)
        ?.trim();
      if (
        !toApproverId ||
        !candidates.some((admin) => admin.id === toApproverId)
      ) {
        setError("اختر مديراً نشطاً من القائمة.");
        return;
      }
      const endsAt = window.prompt("أدخل نهاية التفويض بصيغة ISO:")?.trim();
      if (!endsAt || Number.isNaN(Date.parse(endsAt))) {
        setError("يجب تحديد نهاية صحيحة لفترة التفويض.");
        return;
      }
      input.toApproverId = toApproverId;
      input.startsAt = new Date().toISOString();
      input.endsAt = new Date(endsAt).toISOString();
    }
    if (action === "escalate") input.toRole = "owner";
    setBusy(String(request.id));
    setError("");
    try {
      await manageBackendHrLeaveApproval(String(request.id), input);
      await load(false);
      window.dispatchEvent(new Event("hadir:manager-requests-changed"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر تنفيذ إجراء الموافقة");
    } finally {
      setBusy(null);
    }
  };

  const runLifecycle = async (
    request: any,
    action: "split" | "cancel" | "extend" | "early_return",
  ) => {
    if (request.type !== "hr-leave" || busy) return;
    if (action === "cancel" && !window.confirm("هل تريد إلغاء الإجازة واستعادة رصيدها؟")) return;
    const raw = action === "cancel" ? undefined : window.prompt(
      action === "extend" ? "أدخل النهاية الجديدة بصيغة ISO:" :
      action === "split" ? "أدخل وقت بداية الجزء الثاني بصيغة ISO:" :
      "أدخل وقت العودة الفعلية بصيغة ISO:",
    )?.trim();
    if (action !== "cancel" && (!raw || Number.isNaN(Date.parse(raw)))) {
      setError("أدخل تاريخاً ووقتاً بصيغة ISO صحيحة.");
      return;
    }
    const reason = window.prompt("سبب الإجراء الإداري:")?.trim();
    if (!reason) return;
    const start = Date.parse(String(request.startAt || ""));
    const end = Date.parse(String(request.endAt || ""));
    const value = raw ? Date.parse(raw) : NaN;
    if (action === "extend" && !(value > end)) {
      setError("نهاية التمديد يجب أن تتجاوز نهاية الإجازة الحالية.");
      return;
    }
    if ((action === "split" || action === "early_return") && !(value > start && value < end)) {
      setError("الوقت المحدد يجب أن يقع داخل فترة الإجازة.");
      return;
    }
    setBusy(String(request.id));
    setError("");
    try {
      await updateBackendHrLeaveLifecycle({
        id: String(request.id),
        action,
        idempotencyKey: `manager-leave-${action}-${crypto.randomUUID()}`,
        ...(action === "extend" ? { newEndAt: new Date(value).toISOString() } : {}),
        ...(action === "split" ? { splitAt: new Date(value).toISOString() } : {}),
        ...(action === "early_return" ? { actualReturnAt: new Date(value).toISOString() } : {}),
        reason,
      });
      await load(false);
      window.dispatchEvent(new Event("hadir:manager-requests-changed"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر تحديث دورة حياة الإجازة");
    } finally {
      setBusy(null);
    }
  };

  return (
    <ManagerLayout
      title="طلبات الموظفين"
      subtitle="إجازات واستئذان وانصراف وطلبات فك ربط الهاتف · تتم المزامنة مع الخادم تلقائيًا."
      actions={
        <button
          onClick={() => void load(false)}
          className="btn-secondary text-xs"
        >
          تحديث
        </button>
      }
    >
      <section className="hud-card p-5 border-primary/25">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold">طلبات بانتظار المراجعة</h2>
            <p className="text-xs text-muted-foreground mt-1">
              طلبات فك ربط الهاتف التي يرسلها الموظف من شاشة تسجيل الدخول تظهر
              هنا أيضًا.
            </p>
          </div>
          <span className="badge bg-primary/15 text-primary">
            {loadError
              ? "تعذر التحقق من الطلبات"
              : `${pending.length} بانتظار المراجعة`}
          </span>
        </div>
      </section>

      {error && (
        <div className="hud-card p-4 text-sm border-destructive/30 mt-4">
          <b className="text-destructive">تعذر المزامنة:</b>
          <span className="text-muted-foreground"> {error}</span>
        </div>
      )}

      {loadError && (
        <LoadFailureNotice
          className="mt-4"
          title={requests.length ? "تعذر تحديث الطلبات" : "تعذر تحميل الطلبات"}
          description={
            requests.length
              ? "تعذر جلب أحدث البيانات؛ المعروض هو آخر ما تم تحميله بنجاح."
              : "لم نتمكن من التحقق من الطلبات، لذلك لا يمكن اعتبار القائمة فارغة."
          }
          onRetry={() => void load(false)}
          retrying={refreshing}
        />
      )}

      {loading ? (
        <div className="hud-card p-5 text-center mt-4">جارٍ تحميل الطلبات…</div>
      ) : (
        <>
          {pending.length === 0 && loadError ? (
            <div className="hud-card p-5 text-center text-sm text-muted-foreground mt-4">
              تعذر التحقق من وجود طلبات بانتظار المراجعة.
            </div>
          ) : pending.length === 0 ? (
            <div className="hud-card p-5 text-center text-sm text-muted-foreground mt-4">
              لا توجد طلبات بانتظار المراجعة.
            </div>
          ) : (
            <section className="mt-4">
              <div className="text-sm font-bold mb-2">
                الطلبات الجديدة{" "}
                <span className="badge bg-destructive/15 text-destructive">
                  {pending.length}
                </span>
              </div>
              <div className="space-y-3">
                {pending.map((request) => (
                  <RequestCard
                    key={`${request.type}:${request.id}`}
                    request={request}
                    busy={busy === request.id}
                    review={review}
                    workflow={manageApproval}
                  />
                ))}
              </div>
            </section>
          )}

          {history.length > 0 && (
            <section className="pt-5">
              <div className="text-sm font-bold mb-2">السجل السابق</div>
              <div className="space-y-2">
                {history.slice(0, 50).map((request) => (
                  <HistoryCard
                    key={`${request.type}:${request.id}`}
                    request={request}
                    lifecycle={runLifecycle}
                  />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </ManagerLayout>
  );
}

const HistoryCard = memo(function HistoryCard({
  request,
  lifecycle,
}: {
  request: any;
  lifecycle: (request: any, action: "split" | "cancel" | "extend" | "early_return") => Promise<void>;
}) {
  const manageableLeave = request.type === "hr-leave" && ["approved", "extended"].includes(String(request.status));
  return (
    <section className="hud-card p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="font-bold">
            {request.employeeName} · {request.jobNumber}
          </div>
          <div className="text-xs text-muted-foreground mt-1">
            طلب {typeLabel(request.type)} · {request.reason || "بدون سبب"}
          </div>
          {request.type === "permission" && request.startAt && request.endAt && (
            <div className="text-xs text-muted-foreground mt-1">
              وقت الإذن:{" "}
              {new Date(request.startAt).toLocaleString("ar-SA", {
                timeZone: request.timezone || "UTC",
                dateStyle: "medium",
                timeStyle: "short",
              })}
              {" → "}
              {new Date(request.endAt).toLocaleTimeString("ar-SA", {
                timeZone: request.timezone || "UTC",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </div>
          )}
        </div>
        <span className="badge">{statusLabel(request.status)}</span>
      </div>
      {request.type === "hr-leave" && <ManagerLeaveAttachments requestId={String(request.id)} />}
      {manageableLeave && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="rounded-lg border px-3 py-1.5 text-xs" onClick={() => void lifecycle(request, "cancel")}>إلغاء الإجازة</button>
          <button type="button" className="rounded-lg border px-3 py-1.5 text-xs" onClick={() => void lifecycle(request, "extend")}>تمديد</button>
          <button type="button" className="rounded-lg border px-3 py-1.5 text-xs" onClick={() => void lifecycle(request, "early_return")}>عودة مبكرة</button>
          <button type="button" className="rounded-lg border px-3 py-1.5 text-xs" onClick={() => void lifecycle(request, "split")}>تقسيم</button>
        </div>
      )}
    </section>
  );
});

const RequestCard = memo(function RequestCard({
  request,
  busy,
  review,
  workflow,
}: {
  request: any;
  busy: boolean;
  workflow: (request: any, action: "delegate" | "escalate" | "return_for_edit" | "cancel_delegation") => Promise<void>;
  review: (
    id: string,
    status: "approved" | "rejected",
    type?: string,
  ) => Promise<void>;
}) {
  const isRebind = request.type === "device-rebind";

  return (
    <section
      className={`hud-card p-4 ${
        isRebind ? "border-warning/40 bg-warning/5" : "border-primary/20"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="font-extrabold">
            {request.employeeName}{" "}
            <span className="text-muted-foreground font-normal">
              · {request.jobNumber}
            </span>
          </div>
          <div
            className={`text-sm font-semibold mt-1 ${
              isRebind ? "text-[hsl(var(--warning))]" : "text-primary"
            }`}
          >
            طلب {typeLabel(request.type)}
          </div>
          <div className="text-xs text-muted-foreground mt-1">
            {request.reason || "بدون سبب"}
          </div>
          {request.type === "hr-leave" && (request.startAt || request.endAt) && (
            <div className="text-xs text-muted-foreground mt-1">
              الفترة: {String(request.startAt || "").slice(0, 10)} → {String(request.endAt || "").slice(0, 10)}
            </div>
          )}
          {request.type === "permission" && request.startAt && request.endAt && (
            <div className="text-xs text-muted-foreground mt-1">
              وقت الإذن:{" "}
              {new Date(request.startAt).toLocaleString("ar-SA", {
                timeZone: request.timezone || "UTC",
                dateStyle: "medium",
                timeStyle: "short",
              })}
              {" → "}
              {new Date(request.endAt).toLocaleTimeString("ar-SA", {
                timeZone: request.timezone || "UTC",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </div>
          )}
          {isRebind && request.deviceLabel && (
            <div className="text-xs text-muted-foreground mt-1">
              الهاتف المطلوب: {request.deviceLabel}
            </div>
          )}
          <div className="text-[11px] text-muted-foreground mt-1">
            {new Date(request.createdAt).toLocaleString("ar-SA")}
          </div>
        </div>

        <div className="flex gap-2">
          <button
            disabled={busy}
            onClick={() => void review(request.id, "approved", request.type)}
            className="rounded-xl bg-primary text-primary-foreground px-4 py-2 text-xs font-bold disabled:opacity-50"
          >
            {busy ? "جاري…" : "موافقة"}
          </button>
          <button
            disabled={busy}
            onClick={() => void review(request.id, "rejected", request.type)}
            className="rounded-xl border border-destructive/30 text-destructive px-4 py-2 text-xs font-bold disabled:opacity-50"
          >
            رفض
          </button>
        </div>
      </div>
      {request.type === "hr-leave" && <ManagerLeaveAttachments requestId={String(request.id)} />}
      {request.type === "hr-leave" && (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-border/60 pt-3">
          <button type="button" disabled={busy} className="rounded-lg border px-3 py-1.5 text-xs disabled:opacity-50" onClick={() => void workflow(request, "delegate")}>تفويض الموافقة</button>
          <button type="button" disabled={busy} className="rounded-lg border px-3 py-1.5 text-xs disabled:opacity-50" onClick={() => void workflow(request, "cancel_delegation")}>إلغاء التفويض الحالي</button>
          <button type="button" disabled={busy} className="rounded-lg border px-3 py-1.5 text-xs disabled:opacity-50" onClick={() => void workflow(request, "escalate")}>تصعيد للمالك</button>
          <button type="button" disabled={busy} className="rounded-lg border px-3 py-1.5 text-xs disabled:opacity-50" onClick={() => void workflow(request, "return_for_edit")}>إرجاع للتعديل</button>
        </div>
      )}
    </section>
  );
});

function ManagerLeaveAttachments({ requestId }: { requestId: string }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<HrLeaveAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = async () => {
    setBusy(true);
    setError("");
    try {
      setItems(await getBackendHrLeaveAttachments(requestId, "admin"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر تحميل مرفقات الإجازة.");
    } finally {
      setBusy(false);
    }
  };

  const download = async (item: HrLeaveAttachment) => {
    setBusy(true);
    setError("");
    try {
      const blob = await downloadBackendHrLeaveAttachment(requestId, item.id, "admin");
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = item.fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر تنزيل المرفق.");
    } finally {
      setBusy(false);
    }
  };

  const preview = async (item: HrLeaveAttachment) => {
    const previewWindow = window.open("about:blank", "_blank");
    if (!previewWindow) {
      setError("اسمح بفتح نافذة المعاينة لهذا الموقع.");
      return;
    }
    previewWindow.opener = null;
    previewWindow.document.write(
      '<!doctype html><meta name="referrer" content="no-referrer">',
    );
    previewWindow.document.close();
    setBusy(true);
    setError("");
    try {
      const blob = await downloadBackendHrLeaveAttachment(requestId, item.id, "admin");
      const url = URL.createObjectURL(blob);
      previewWindow.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (cause) {
      previewWindow.close();
      setError(cause instanceof Error ? cause.message : "تعذرت معاينة المرفق.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 border-t border-border/60 pt-3">
      <button
        type="button"
        disabled={busy}
        className="rounded-lg border px-3 py-1.5 text-xs disabled:opacity-50"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next && items.length === 0) void load();
        }}
      >
        {open ? "إخفاء المرفقات" : `عرض المرفقات (${items.length})`}
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          {busy && <p className="text-xs text-muted-foreground">جارٍ تحميل المرفقات…</p>}
          {items.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/40 p-2 text-xs">
              <div className="min-w-0">
                <div className="truncate font-bold">{item.fileName}</div>
                <div className="text-muted-foreground">{Math.max(1, Math.round(item.sizeBytes / 1024))} KB · {new Date(item.createdAt).toLocaleDateString("ar-EG")}{item.expiresAt ? ` · تنتهي ${new Date(item.expiresAt).toLocaleDateString("ar-EG")}` : ""}</div>
              </div>
              <div className="flex items-center gap-2">
                {(item.contentType === "application/pdf" || item.contentType.startsWith("image/")) && (
                  <button type="button" disabled={busy} onClick={() => void preview(item)} className="rounded-lg border px-2 py-1 disabled:opacity-50">معاينة</button>
                )}
                <button type="button" disabled={busy} onClick={() => void download(item)} className="rounded-lg border px-2 py-1 disabled:opacity-50">تنزيل</button>
              </div>
            </div>
          ))}
          {!busy && items.length === 0 && !error && <p className="text-xs text-muted-foreground">لا توجد مرفقات.</p>}
        </div>
      )}
    </div>
  );
}
