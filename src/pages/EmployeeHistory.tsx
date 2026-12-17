import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { currentSession } from "@/lib/auth";
import LoadFailureNotice from "@/components/LoadFailureNotice";
import { getBackendAttendance, getBackendRequests } from "@/lib/backend";
import { formatDate, formatTime, todayKey } from "@/lib/utils";
import { getSystemTimeZone } from "@/lib/systemTimezone";

export default function EmployeeHistory() {
  const nav = useNavigate();
  const session = currentSession();
  const [attendance, setAttendance] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryVersion, setRetryVersion] = useState(0);

  useEffect(() => {
    if (!session) {
      nav("/login", { replace: true });
      return;
    }
    let alive = true;
    setLoading(true);
    setError("");
    (async () => {
      try {
        const [a, r] = await Promise.all([
          getBackendAttendance(1000),
          getBackendRequests(),
        ]);
        if (!alive) return;
        setAttendance(
          a.filter((x: any) => x.employeeId === session.employeeId),
        );
        setRequests(r.filter((x: any) => x.employeeId === session.employeeId));
      } catch (e) {
        if (alive)
          setError(e instanceof Error ? e.message : "تعذر تحميل السجل");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [session, nav, retryVersion]);

  const retryLoad = () => {
    setError("");
    setLoading(true);
    setRetryVersion((value) => value + 1);
  };

  const systemTimeZone = getSystemTimeZone();
  const rows = useMemo(() => {
    const map = new Map<string, any>();
    for (const a of attendance) {
      const timestamp = String(a.timestamp ?? "");
      const instant = new Date(timestamp);
      if (!timestamp || Number.isNaN(instant.getTime())) continue;
      const day = todayKey(instant, systemTimeZone);
      const row = map.get(day) || {
        day,
        date: timestamp,
        checkIn: null,
        checkOut: null,
      };
      if (a.type === "check-in" || a.type === "in") row.checkIn = a.timestamp;
      if (a.type === "check-out" || a.type === "out")
        row.checkOut = a.timestamp;
      map.set(day, row);
    }
    return [...map.values()].sort((a, b) => b.day.localeCompare(a.day));
  }, [attendance, systemTimeZone]);

  return (
    <div className="w-full space-y-4">
      <div className="w-full space-y-4">
        {loading && (
          <section className="hud-card p-5 text-center text-sm">
            جاري تحميل السجل…
          </section>
        )}
        {error && (
          <LoadFailureNotice
            title="تعذر تحميل السجل"
            description={error}
            onRetry={retryLoad}
            retrying={loading}
          />
        )}{" "}
        {!loading && !error && (
          <>
            <section className="hud-card p-4">
              <h2 className="font-bold mb-3">الحضور والانصراف</h2>
              <div className="space-y-2">
                {rows.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    لا توجد سجلات بعد.
                  </p>
                ) : (
                  rows.map((r) => (
                    <div
                      key={r.day}
                      className="rounded-xl border border-border p-3 grid grid-cols-3 gap-2 text-xs"
                    >
                      <span>{formatDate(r.date, systemTimeZone)}</span>
                      <span>
                        حضور:{" "}
                        {r.checkIn
                          ? formatTime(r.checkIn, systemTimeZone)
                          : "—"}
                      </span>
                      <span>
                        انصراف:{" "}
                        {r.checkOut
                          ? formatTime(r.checkOut, systemTimeZone)
                          : "—"}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>
            <section className="hud-card p-4">
              <h2 className="font-bold mb-3">طلبات الإذن والإجازة</h2>
              <div className="space-y-2">
                {requests.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    لا توجد طلبات.
                  </p>
                ) : (
                  requests.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-xl border border-border p-3 flex items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <div className="font-bold">
                          {r.type === "permission"
                            ? "استئذان"
                            : r.type === "leave"
                              ? "إجازة"
                              : "انصراف"}
                        </div>
                        <div className="text-muted-foreground mt-1">
                          {r.reason || "بدون سبب"}
                        </div>
                      </div>
                      <span className="badge">
                        {r.status === "approved"
                          ? "موافق عليه"
                          : r.status === "rejected"
                            ? "مرفوض"
                            : r.status === "confirmed"
                              ? "تم التأكيد"
                              : "قيد المراجعة"}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
