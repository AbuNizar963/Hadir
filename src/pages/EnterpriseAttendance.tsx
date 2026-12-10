import { useCallback, useEffect, useMemo, useState } from "react";
import ManagerLayout from "@/components/layout/ManagerLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { getSystemTimeZone } from "@/lib/systemTimezone";
import {
  getEnterpriseActivity,
  getEnterpriseDayStatus,
  getEnterpriseEmployees,
  getEnterpriseHours,
  getEnterpriseShifts,
  type EnterpriseActivityRow,
  type EnterpriseDayStatusRow,
  type EnterpriseEmployee,
  type EnterpriseHoursRow,
  type EnterpriseShiftRow,
} from "@/lib/enterpriseAttendance";
import { CalendarDays, Clock3, ListChecks, RefreshCw, ShieldCheck } from "lucide-react";

const statusLabels: Record<string, string> = {
  PRESENT: "حاضر",
  LATE: "حضور متأخر",
  ABSENT: "متغيب",
  OPEN_SHIFT: "مناوبة مفتوحة",
  NOT_STARTED: "لم يحِن موعد الدوام",
  REST: "يوم راحة مجدول",
  LEAVE: "إجازة معتمدة",
  HOLIDAY: "عطلة رسمية",
  INVALID: "خلل في جدول الدوام",
};

const eventLabels: Record<string, string> = {
  CHECK_IN: "دخول",
  CHECK_OUT: "خروج",
  BREAK_START: "بداية استراحة",
  BREAK_END: "نهاية استراحة",
  ADJUSTMENT: "تعديل",
};

const shiftLabels: Record<string, string> = {
  COMPLETE: "مكتملة",
  OPEN: "مفتوحة",
  MISSING_CHECK_OUT: "انصراف غير مسجل",
  OVERDUE_OPEN_SHIFT: "مناوبة مفتوحة متأخرة",
  NO_SHOW: "متغيب",
  SCHEDULED: "مجدولة",
  INVALID: "غير صالحة",
};

type Tab = "activity" | "status" | "shifts" | "hours";

function todayInZone(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function timeLabel(iso: string | null, timeZone: string): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("ar", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

function dateLabel(iso: string | null, timeZone: string): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("ar", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

export default function EnterpriseAttendance() {
  const timezone = getSystemTimeZone();
  const [date, setDate] = useState(() => todayInZone(timezone));
  const [employeeId, setEmployeeId] = useState("all");
  const [tab, setTab] = useState<Tab>("activity");
  const [employees, setEmployees] = useState<EnterpriseEmployee[]>([]);
  const [activity, setActivity] = useState<EnterpriseActivityRow[]>([]);
  const [statusRows, setStatusRows] = useState<EnterpriseDayStatusRow[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [shifts, setShifts] = useState<EnterpriseShiftRow[]>([]);
  const [hours, setHours] = useState<EnterpriseHoursRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    getEnterpriseEmployees()
      .then(setEmployees)
      .catch(() => setEmployees([]));
  }, []);

  const scopedEmployee = employeeId === "all" ? undefined : employeeId;

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [status, events] = await Promise.all([
        getEnterpriseDayStatus(date, scopedEmployee),
        getEnterpriseActivity(date, scopedEmployee),
      ]);
      setStatusRows(status.employees || []);
      setCounts(status.counts || {});
      setActivity(events);
      if (scopedEmployee) {
        const [shiftRows, hourRows] = await Promise.all([
          getEnterpriseShifts(scopedEmployee, date, date),
          getEnterpriseHours(date, date, scopedEmployee),
        ]);
        setShifts(shiftRows);
        setHours(hourRows);
      } else {
        setShifts([]);
        const hourRows = await getEnterpriseHours(date, date);
        setHours(hourRows);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر تحميل تقارير المحرك");
    } finally {
      setLoading(false);
    }
  }, [date, scopedEmployee]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalMinutes = useMemo(
    () => statusRows.reduce((total, row) => total + (row.minutes?.actual || 0), 0),
    [statusRows],
  );

  const tabs: Array<{ id: Tab; label: string; icon: typeof ListChecks }> = [
    { id: "activity", label: "حركة اليوم", icon: ListChecks },
    { id: "status", label: "حالة اليوم", icon: ShieldCheck },
    { id: "shifts", label: "المناوبات", icon: Clock3 },
    { id: "hours", label: "الساعات", icon: CalendarDays },
  ];

  return (
    <ManagerLayout title="سجل الحركة والمناوبات">
      <div className="space-y-6" dir="rtl">
        <Card>
          <CardHeader className="gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-xl">محرك الحضور المؤسسي</CardTitle>
                <CardDescription>
                  يقرأ هذا التقرير سجل الأحداث الخام كما وقعت فعليًا، ويربط المناوبات حتى لو تجاوزت منتصف الليل.
                  لا يغيّر تصميم التقرير اليومي المعتمد.
                </CardDescription>
              </div>
              <Button variant="outline" onClick={() => void load()} disabled={loading}>
                <RefreshCw className={`ml-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
                تحديث
              </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1">
                <label className="text-sm text-muted-foreground" htmlFor="enterprise-date">
                  التاريخ
                </label>
                <Input
                  id="enterprise-date"
                  type="date"
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-sm text-muted-foreground" htmlFor="enterprise-employee">
                  الموظف
                </label>
                <Select value={employeeId} onValueChange={setEmployeeId}>
                  <SelectTrigger id="enterprise-employee">
                    <SelectValue placeholder="كل الموظفين" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">كل الموظفين</SelectItem>
                    {employees.map((employee) => (
                      <SelectItem key={employee.id} value={employee.id}>
                        {employee.name} — {employee.jobNumber}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <span className="text-sm text-muted-foreground">المنطقة الزمنية</span>
                <div className="flex h-10 items-center rounded-md border bg-muted/40 px-3 text-sm">
                  {timezone}
                </div>
              </div>
            </div>
          </CardHeader>
        </Card>

        {error ? (
          <Card className="border-destructive/40">
            <CardContent className="pt-6 text-sm text-destructive">{error}</CardContent>
          </Card>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Object.entries(statusLabels)
            .filter(([key]) => ["PRESENT", "LATE", "ABSENT", "OPEN_SHIFT"].includes(key))
            .map(([key, label]) => (
              <Card key={key}>
                <CardContent className="flex items-center justify-between pt-6">
                  <span className="text-sm text-muted-foreground">{label}</span>
                  <span className="text-2xl font-semibold">{counts[key] || 0}</span>
                </CardContent>
              </Card>
            ))}
        </div>

        <div className="flex flex-wrap gap-2">
          {tabs.map((item) => {
            const Icon = item.icon;
            return (
              <Button
                key={item.id}
                variant={tab === item.id ? "default" : "outline"}
                onClick={() => setTab(item.id)}
              >
                <Icon className="ml-2 h-4 w-4" />
                {item.label}
              </Button>
            );
          })}
        </div>

        {tab === "activity" ? (
          <Card>
            <CardHeader>
              <CardTitle>حركة اليوم الفعلية</CardTitle>
              <CardDescription>
                كل حدث يظهر في يوم وقوعه الفعلي وفق المنطقة الزمنية السارية وقت الحدث. الأحداث الملغاة تظهر
                بوسم واضح ولا تُحذف من السجل.
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b text-right text-muted-foreground">
                    <th className="p-2">الوقت</th>
                    <th className="p-2">الموظف</th>
                    <th className="p-2">الحدث</th>
                    <th className="p-2">المصدر</th>
                    <th className="p-2">الجهاز</th>
                    <th className="p-2">الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {activity.map((event) => {
                    const employee = employees.find((item) => item.id === event.employeeId);
                    return (
                      <tr key={event.eventId} className="border-b last:border-0">
                        <td className="p-2 font-mono">{timeLabel(event.occurredAt, event.timezone)}</td>
                        <td className="p-2">{employee?.name || event.employeeId}</td>
                        <td className="p-2">{eventLabels[event.type] || event.type}</td>
                        <td className="p-2">{event.source}</td>
                        <td className="p-2 text-muted-foreground">{event.deviceId || "—"}</td>
                        <td className="p-2">
                          {event.voided ? (
                            <Badge variant="destructive">ملغى</Badge>
                          ) : event.amended ? (
                            <Badge variant="secondary">مصحح</Badge>
                          ) : (
                            <Badge variant="outline">ساري</Badge>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {!activity.length ? (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-muted-foreground">
                        لا توجد أحداث في هذا التاريخ.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </CardContent>
          </Card>
        ) : null}

        {tab === "status" ? (
          <Card>
            <CardHeader>
              <CardTitle>حالة اليوم</CardTitle>
              <CardDescription>
                المجدول والفعلي والمقدّر قيم منفصلة. الساعات المعروضة للمناوبة المفتوحة تقديرية وليست معتمدة.
                إجمالي الدقائق الفعلية: {totalMinutes}.
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead>
                  <tr className="border-b text-right text-muted-foreground">
                    <th className="p-2">الموظف</th>
                    <th className="p-2">الحالة</th>
                    <th className="p-2">المجدول</th>
                    <th className="p-2">الفعلي</th>
                    <th className="p-2">التأخير</th>
                    <th className="p-2">الانصراف المبكر</th>
                    <th className="p-2">الإضافي</th>
                    <th className="p-2">الاستثناءات</th>
                  </tr>
                </thead>
                <tbody>
                  {statusRows.map((row) => (
                    <tr key={row.employeeId} className="border-b last:border-0">
                      <td className="p-2">
                        <div className="font-medium">{row.employeeName}</div>
                        <div className="text-xs text-muted-foreground">{row.jobNumber}</div>
                      </td>
                      <td className="p-2">
                        <Badge variant={row.status === "ABSENT" ? "destructive" : "outline"}>
                          {statusLabels[row.status] || row.status}
                        </Badge>
                      </td>
                      <td className="p-2 font-mono">
                        {timeLabel(row.scheduledStart, timezone)} — {timeLabel(row.scheduledEnd, timezone)}
                      </td>
                      <td className="p-2 font-mono">
                        {timeLabel(row.actualStart, timezone)} — {timeLabel(row.actualEnd, timezone)}
                      </td>
                      <td className="p-2">{row.minutes.late} د</td>
                      <td className="p-2">{row.minutes.earlyLeave} د</td>
                      <td className="p-2">{row.minutes.overtime} د</td>
                      <td className="p-2 text-xs text-muted-foreground">
                        {row.exceptions.length ? row.exceptions.join("، ") : "—"}
                      </td>
                    </tr>
                  ))}
                  {!statusRows.length ? (
                    <tr>
                      <td colSpan={8} className="p-6 text-center text-muted-foreground">
                        لا توجد صفوف لهذا اليوم.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </CardContent>
          </Card>
        ) : null}

        {tab === "shifts" ? (
          <Card>
            <CardHeader>
              <CardTitle>تقرير المناوبات</CardTitle>
              <CardDescription>
                يربط بداية المناوبة بنهايتها ولو امتدت عدة أيام. اختر موظفًا لعرض مناوباته.
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              {!scopedEmployee ? (
                <p className="text-sm text-muted-foreground">اختر موظفًا من القائمة أعلاه.</p>
              ) : (
                <table className="w-full min-w-[980px] text-sm">
                  <thead>
                    <tr className="border-b text-right text-muted-foreground">
                      <th className="p-2">البداية المجدولة</th>
                      <th className="p-2">النهاية المجدولة</th>
                      <th className="p-2">الدخول</th>
                      <th className="p-2">الخروج</th>
                      <th className="p-2">الحالة</th>
                      <th className="p-2">أيام المناوبة</th>
                      <th className="p-2">استراحة مدفوعة</th>
                      <th className="p-2">استراحة غير مدفوعة</th>
                      <th className="p-2">الدقائق الفعلية</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shifts.map((shift) => (
                      <tr key={shift.shiftId} className="border-b last:border-0">
                        <td className="p-2 font-mono">
                          {dateLabel(shift.scheduledStart, timezone)} {timeLabel(shift.scheduledStart, timezone)}
                        </td>
                        <td className="p-2 font-mono">
                          {dateLabel(shift.scheduledEnd, timezone)} {timeLabel(shift.scheduledEnd, timezone)}
                        </td>
                        <td className="p-2 font-mono">{timeLabel(shift.actualStart, timezone)}</td>
                        <td className="p-2 font-mono">{timeLabel(shift.actualEnd, timezone)}</td>
                        <td className="p-2">
                          <Badge variant={shift.status === "COMPLETE" ? "outline" : "secondary"}>
                            {shiftLabels[shift.status] || shift.status}
                          </Badge>
                        </td>
                        <td className="p-2 text-xs">{shift.calendarDays.join("، ")}</td>
                        <td className="p-2">{shift.paidBreakMinutes}</td>
                        <td className="p-2">{shift.unpaidBreakMinutes}</td>
                        <td className="p-2">{shift.workedMinutes}</td>
                      </tr>
                    ))}
                    {!shifts.length ? (
                      <tr>
                        <td colSpan={9} className="p-6 text-center text-muted-foreground">
                          لا توجد مناوبات لهذا الموظف في التاريخ المحدد.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        ) : null}

        {tab === "hours" ? (
          <Card>
            <CardHeader>
              <CardTitle>تقرير الساعات</CardTitle>
              <CardDescription>
                يعرض الساعات المجدولة والفعيلة والمعتمدة والقابلة للدفع كما احتُسبت واعتُمدت، مع فصل الإضافي
                والليلي والعمل في العطلات.
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-sm">
                <thead>
                  <tr className="border-b text-right text-muted-foreground">
                    <th className="p-2">التاريخ</th>
                    <th className="p-2">الموظف</th>
                    <th className="p-2">المناوبات</th>
                    <th className="p-2">المجدول</th>
                    <th className="p-2">الفعلي</th>
                    <th className="p-2">المعتمد</th>
                    <th className="p-2">القابل للدفع</th>
                    <th className="p-2">الإضافي</th>
                    <th className="p-2">الليلي</th>
                  </tr>
                </thead>
                <tbody>
                  {hours.map((row) => {
                    const employee = employees.find((item) => item.id === row.employeeId);
                    return (
                      <tr key={`${row.employeeId}-${row.attendanceDay}`} className="border-b last:border-0">
                        <td className="p-2 font-mono">{row.attendanceDay}</td>
                        <td className="p-2">{employee?.name || row.employeeId}</td>
                        <td className="p-2">{row.shifts}</td>
                        <td className="p-2">{row.minutes.scheduled}</td>
                        <td className="p-2">{row.minutes.actual}</td>
                        <td className="p-2">{row.minutes.approved}</td>
                        <td className="p-2">{row.minutes.payable}</td>
                        <td className="p-2">{row.minutes.overtime}</td>
                        <td className="p-2">{row.minutes.night}</td>
                      </tr>
                    );
                  })}
                  {!hours.length ? (
                    <tr>
                      <td colSpan={9} className="p-6 text-center text-muted-foreground">
                        لا توجد تقييمات محفوظة لهذا التاريخ. شغّل إعادة الحساب من واجهة المحرك أو انتظر
                        المزامنة.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </CardContent>
          </Card>
        ) : null}
      </div>
    </ManagerLayout>
  );
}
