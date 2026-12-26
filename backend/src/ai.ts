import { localDateTime } from "./attendance-period";
import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "./system-timezone";
type AIModel = {
  run(
    model: string,
    input: Record<string, unknown>,
    options?: { rejectIfBusy?: boolean },
  ): Promise<any>;
};

type Env = {
  AI?: AIModel;
  GEMINI_API_KEY?: string;
  APP_ORIGIN?: string;
  APP_TIMEZONE?: string;
  DB?: D1Database;
};
function trimText(value: unknown, max = 12000) {
  return String(value ?? "").slice(0, max);
}
function norm(v: unknown) {
  return String(v ?? "")
    .trim()
    .toLowerCase();
}
function cors(env: Env) {
  const headers: Record<string, string> = {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-methods": "POST,OPTIONS",
    "access-control-allow-headers": "Content-Type, Authorization",
    "cache-control": "no-store",
    vary: "Origin",
  };
  const allowedOrigin = String(env.APP_ORIGIN || "")
    .trim()
    .replace(/\/$/, "");

  // Credentialed CORS cannot use '*'. Fail closed when APP_ORIGIN is missing
  // rather than reflecting an arbitrary caller or emitting an invalid policy.
  if (allowedOrigin) {
    headers["access-control-allow-origin"] = allowedOrigin;
    headers["access-control-allow-credentials"] = "true";
  }
  return headers;
}
function reply(data: unknown, status: number, env: Env) {
  return new Response(JSON.stringify(data), { status, headers: cors(env) });
}
function isConversation(q: string) {
  return /^(مرحبا|مرحباً|اهلا|أهلا|هلا|هاي|هلو|السلام عليكم|صباح الخير|مساء الخير|كيفك|كيف حالك|شكرا|شكرًا|هههه+|فاشل|وين الله|من انت|من أنت|ما اسمك|ماذا تستطيع|شو بتعمل|ماذا تفعل|من هو ربك|من الله)\s*[؟?!.,،]*$/iu.test(
    q.trim(),
  );
}
function isHadirQuestion(q: string) {
  return /(حضور|حاضر|غياب|غائب|تأخر|متأخر|هروب|هرب|إجاز|اجاز|دوام|موظف|موظفين|سجل حضور|لم يسجل|نسبة الحضور|حالة الموظفين|تسجيلات|سجلات|راتب|مناوبة|جدول|shift|attendance|absence|leave|escape|طلب|طلبات|نشط|موقوف|إحصاء|تقرير|هذا الشهر|هذا العام|اليوم)/iu.test(
    q,
  );
}
function dateInZone(timeZone = DEFAULT_SYSTEM_TIME_ZONE) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function isoDay(value: any, timeZone = DEFAULT_SYSTEM_TIME_ZONE) {
  const s = String(value || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const date = new Date(s);
  if (!Number.isFinite(date.getTime()))
    return s.length >= 10 ? s.slice(0, 10) : "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function isCheckIn(type: any) {
  const t = norm(type);
  return (
    t.includes("check-in") ||
    t.includes("check in") ||
    t === "in" ||
    t.includes("حضور") ||
    t.includes("دخول") ||
    t.includes("تسجيل دخول")
  );
}
function isCheckOut(type: any) {
  const t = norm(type);
  return (
    t.includes("check-out") ||
    t.includes("check out") ||
    t === "out" ||
    t.includes("انصراف") ||
    t.includes("خروج") ||
    t.includes("تسجيل خروج")
  );
}
function approvedStatus(status: any) {
  return /(approved|accept|موافق|معتمد|مقبول)/iu.test(String(status || ""));
}
function workWeekDays(employee: any) {
  try {
    const raw = JSON.parse(String(employee.workDaysJson || "[]"));
    return Array.isArray(raw)
      ? raw
          .map((x: any) => Number(x))
          .filter((x: number) => Number.isInteger(x) && x >= 0 && x <= 6)
      : [];
  } catch {
    return [];
  }
}
function dateFromISO(s: string) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function isoUTC(d: Date) {
  return d.toISOString().slice(0, 10);
}
function employeeAnalytics(data: any, timeZone = DEFAULT_SYSTEM_TIME_ZONE) {
  const toLocalDay = (value: any) => isoDay(value, timeZone);
  const employee = data?.employee || {};
  const attendance = Array.isArray(data?.attendance) ? data.attendance : [];
  const attendanceFacts = Array.isArray(data?.attendanceFacts)
    ? data.attendanceFacts
    : [];
  const hasCentralFacts = attendanceFacts.length > 0;
  const leaveRequests = Array.isArray(data?.leaveRequests)
    ? data.leaveRequests
    : [];
  const requests = Array.isArray(data?.requests) ? data.requests : [];
  const escapes = Array.isArray(data?.escapes) ? data.escapes : [];
  const today = dateInZone(timeZone),
    year = today.slice(0, 4),
    month = today.slice(0, 7);
  const records = attendance.filter((a: any) => String(a.timestamp || ""));
  const checkIns = records
    .filter((a: any) => isCheckIn(a.type))
    .sort((a: any, b: any) =>
      String(b.timestamp).localeCompare(String(a.timestamp)),
    );
  const thisYearIns = checkIns.filter((a: any) =>
    toLocalDay(a.timestamp).startsWith(year),
  );
  const thisMonthIns = checkIns.filter((a: any) =>
    toLocalDay(a.timestamp).startsWith(month),
  );
  const lateRecords = thisYearIns.filter((a: any) => {
    const ts = new Date(a.timestamp);
    if (Number.isNaN(ts.getTime())) return false;
    const m = /^(\d{1,2}):(\d{2})/.exec(
      String(employee.workStartTime || ""),
    );
    if (!m) return false;
    const scheduled = localDateTime(
      toLocalDay(a.timestamp),
      `${m[1]}:${m[2]}`,
      timeZone,
    );
    return (
      ts.getTime() >
      scheduled.getTime() + Number(employee.gracePeriodMinutes || 0) * 60000
    );
  });
  const factDay = (row: any) => String(row.attendanceDay || "");
  const factsYear = attendanceFacts.filter((row: any) =>
    factDay(row).startsWith(year),
  );
  const factsMonth = factsYear.filter((row: any) =>
    factDay(row).startsWith(month),
  );
  const factPresent = (row: any) =>
    ["PRESENT", "LATE"].includes(String(row.status || "").toUpperCase()) ||
    Boolean(row.checkInAt);
  const factLate = (row: any) =>
    String(row.status || "").toUpperCase() === "LATE" ||
    Number(row.lateMinutes || 0) > 0;
  const centralPresentYear = factsYear.filter(factPresent);
  const centralPresentMonth = factsMonth.filter(factPresent);
  const centralLateYear = factsYear.filter(factLate);
  const centralLateMonth = factsMonth.filter(factLate);
  const centralAbsenceDates = factsYear
    .filter((row: any) => String(row.status || "").toUpperCase() === "ABSENT")
    .map(factDay);
  const centralTodayFacts = attendanceFacts.filter(
    (row: any) => factDay(row) === today,
  );
  const centralWorkedMinutes = factsYear.reduce(
    (total: number, row: any) => total + Math.max(0, Number(row.workedMinutes || 0)),
    0,
  );
  const centralEarlyLeaveMinutes = factsYear.reduce(
    (total: number, row: any) => total + Math.max(0, Number(row.earlyLeaveMinutes || 0)),
    0,
  );
  const centralOvertimeMinutes = factsYear.reduce(
    (total: number, row: any) => total + Math.max(0, Number(row.overtimeMinutes || 0)),
    0,
  );
  const approvedLeaves = leaveRequests.filter((r: any) =>
    approvedStatus(r.status),
  );
  const yearLeaves = approvedLeaves.filter((r: any) => {
    const s = toLocalDay(r.startDate || r.start_date),
      e = toLocalDay(r.endDate || r.end_date || s);
    return (s && s.startsWith(year)) || (e && e.startsWith(year));
  });
  const todayLeave = approvedLeaves.filter((r: any) => {
    const s = toLocalDay(r.startDate || r.start_date),
      e = toLocalDay(r.endDate || r.end_date || s);
    return s && e && s <= today && today <= e;
  });
  const thisYearEscapes = escapes.filter((x: any) =>
    toLocalDay(x.timestamp).startsWith(year),
  );
  const todayAttendance = records.filter(
    (a: any) => toLocalDay(a.timestamp) === today,
  );
  const checkInDays = new Set(
    thisYearIns.map((a: any) => toLocalDay(a.timestamp)),
  );
  const leaveRanges = yearLeaves
    .map((r: any) => ({
      start: toLocalDay(r.startDate || r.start_date),
      end: toLocalDay(r.endDate || r.end_date || r.startDate || r.start_date),
    }))
    .filter((r: any) => r.start);
  const leaveDay = (d: string) =>
    leaveRanges.some((r: any) => d >= r.start && d <= r.end);
  const weekDays = workWeekDays(employee);
  const absenceDatesYear: string[] = [];
  let scheduledDaysYear = 0;
  if (weekDays.length) {
    for (
      let d = dateFromISO(`${year}-01-01`), end = dateFromISO(today);
      d <= end;
      d.setUTCDate(d.getUTCDate() + 1)
    ) {
      const ds = isoUTC(d);
      if (weekDays.includes(d.getUTCDay()) && !leaveDay(ds)) {
        scheduledDaysYear++;
        if (!checkInDays.has(ds)) absenceDatesYear.push(ds);
      }
    }
  }
  const scheduledToday = weekDays.includes(dateFromISO(today).getUTCDay());
  const lastCheckIn = checkIns[0] || null;
  return {
    employee: {
      name: employee.name,
      jobNumber: employee.jobNumber,
      status: employee.status,
      scheduleType: employee.scheduleType,
      workStartTime: employee.workStartTime,
      workEndTime: employee.workEndTime,
      gracePeriodMinutes: employee.gracePeriodMinutes,
      rotationDaysOn: employee.rotationDaysOn,
      rotationDaysOff: employee.rotationDaysOff,
      workDaysJson: employee.workDaysJson,
    },
    today,
    attendanceCountAll: hasCentralFacts ? centralPresentYear.length : checkIns.length,
    attendanceCountYear: hasCentralFacts ? centralPresentYear.length : thisYearIns.length,
    attendanceCountMonth: hasCentralFacts ? centralPresentMonth.length : thisMonthIns.length,
    presentDaysYear: hasCentralFacts
      ? new Set(centralPresentYear.map(factDay)).size
      : new Set(thisYearIns.map((x: any) => toLocalDay(x.timestamp))).size,
    presentDaysMonth: hasCentralFacts
      ? new Set(centralPresentMonth.map(factDay)).size
      : new Set(thisMonthIns.map((x: any) => toLocalDay(x.timestamp))).size,
    lateCountYear: hasCentralFacts ? centralLateYear.length : lateRecords.length,
    lateCountMonth: hasCentralFacts
      ? centralLateMonth.length
      : lateRecords.filter((x: any) => toLocalDay(x.timestamp).startsWith(month)).length,
    lateDatesYear: hasCentralFacts
      ? centralLateYear.map(factDay)
      : lateRecords.map((x: any) => toLocalDay(x.timestamp)),
    scheduledWorkDaysYear: scheduledDaysYear,
    absenceCountYear: hasCentralFacts
      ? centralAbsenceDates.length
      : weekDays.length
        ? absenceDatesYear.length
        : null,
    absenceDatesYear: hasCentralFacts
      ? centralAbsenceDates
      : weekDays.length
        ? absenceDatesYear
        : [],
    lastCheckIn: lastCheckIn
      ? { timestamp: lastCheckIn.timestamp, type: lastCheckIn.type }
      : null,
    todayCheckIns: todayAttendance
      .filter((a: any) => isCheckIn(a.type))
      .map((a: any) => ({ timestamp: a.timestamp, type: a.type })),
    todayCheckOuts: todayAttendance
      .filter((a: any) => isCheckOut(a.type))
      .map((a: any) => ({ timestamp: a.timestamp, type: a.type })),
    workedMinutesYear: hasCentralFacts ? centralWorkedMinutes : undefined,
    earlyLeaveMinutesYear: hasCentralFacts ? centralEarlyLeaveMinutes : undefined,
    overtimeMinutesYear: hasCentralFacts ? centralOvertimeMinutes : undefined,
    centralTodayStatus: hasCentralFacts
      ? centralTodayFacts.map((row: any) => ({
          status: row.status,
          checkInAt: row.checkInAt,
          checkOutAt: row.checkOutAt,
        }))
      : undefined,
    scheduledToday,
    todayLeave: todayLeave.map((r: any) => ({
      type: r.type,
      reason: r.reason,
      status: r.status,
      startDate: r.startDate,
      endDate: r.endDate,
    })),
    approvedLeavesYear: yearLeaves.map((r: any) => ({
      type: r.type,
      reason: r.reason,
      startDate: r.startDate,
      endDate: r.endDate,
      status: r.status,
    })),
    pendingLeaveRequests: leaveRequests.filter(
      (r: any) => !approvedStatus(r.status),
    ).length,
    escapeCountYear: thisYearEscapes.length,
    escapeDatesYear: thisYearEscapes.map((x: any) => toLocalDay(x.timestamp)),
    requestsCount: requests.length,
    requestsByStatus: requests.reduce(
      (o: any, r: any) => (
        (o[String(r.status || "unknown")] =
          (o[String(r.status || "unknown")] || 0) + 1),
        o
      ),
      {},
    ),
  };
}
function analytics(data: any, timeZone = DEFAULT_SYSTEM_TIME_ZONE) {
  const toLocalDay = (value: any) => isoDay(value, timeZone);
  const employees = Array.isArray(data?.employees) ? data.employees : [],
    attendance = Array.isArray(data?.attendance) ? data.attendance : [],
    leaveRequests = Array.isArray(data?.leaveRequests)
      ? data.leaveRequests
      : [],
    escapes = Array.isArray(data?.escapes) ? data.escapes : [],
    requests = Array.isArray(data?.requests) ? data.requests : [];
  const attendanceFacts = Array.isArray(data?.attendanceFacts)
    ? data.attendanceFacts
    : [];
  const hasCentralFacts = attendanceFacts.length > 0;
  const today = dateInZone(timeZone),
    year = today.slice(0, 4),
    month = today.slice(0, 7);
  const factToday = attendanceFacts.filter(
    (row: any) => String(row.attendanceDay || "") === today,
  );
  const factYear = attendanceFacts.filter((row: any) =>
    String(row.attendanceDay || "").startsWith(year),
  );
  const active = employees.filter((e: any) => norm(e.status) === "active"),
    suspended = employees.filter((e: any) => norm(e.status) === "suspended");
  const todayAtt = attendance.filter(
      (a: any) => toLocalDay(a.timestamp) === today,
    ),
    yearAtt = attendance.filter((a: any) =>
      toLocalDay(a.timestamp).startsWith(year),
    ),
    monthAtt = attendance.filter((a: any) =>
      toLocalDay(a.timestamp).startsWith(month),
    );
  const presentIds = new Set(
    (hasCentralFacts ? factToday.filter((row: any) =>
      ["PRESENT", "LATE"].includes(String(row.status || "").toUpperCase()) ||
      Boolean(row.checkInAt),
    ) : todayAtt.filter((a: any) => isCheckIn(a.type))).map((a: any) =>
      String(a.employeeId || a.employee_id || ""),
    ),
  );
  const approvedLeaves = leaveRequests.filter((r: any) =>
    approvedStatus(r.status),
  );
  const todayLeaves = approvedLeaves.filter((r: any) => {
    const s = toLocalDay(r.startDate || r.start_date),
      e = toLocalDay(r.endDate || r.end_date || s);
    return s && e && s <= today && today <= e;
  });
  const leaveIds = new Set(
    todayLeaves.map((r: any) => String(r.employeeId || r.employee_id || "")),
  );
  const centralStatusByEmployee = new Map(
    factToday.map((row: any) => [String(row.employeeId || ""), String(row.status || "")]),
  );
  const absent = active
    .filter(
      (e: any) => {
        const id = String(e.id);
        if (leaveIds.has(id)) return false;
        if (hasCentralFacts && centralStatusByEmployee.has(id))
          return String(centralStatusByEmployee.get(id)).toUpperCase() === "ABSENT";
        return !presentIds.has(id);
      },
    )
    .map((e: any) => ({
      name: e.name,
      jobNumber: e.jobNumber,
      status: e.status,
    }));
  const todayEscapes = escapes.filter(
      (x: any) => toLocalDay(x.timestamp) === today,
    ),
    monthEscapes = escapes.filter((x: any) =>
      toLocalDay(x.timestamp).startsWith(month),
    ),
    yearEscapes = escapes.filter((x: any) =>
      toLocalDay(x.timestamp).startsWith(year),
    );
  const employeeMap = new Map<string, any>(
    employees.map((employee: any): [string, any] => [String(employee.id), employee]),
  );
  const byEmployee = new Map<string, any>();
  const rankingRows = hasCentralFacts
    ? factYear.filter((row: any) =>
        ["PRESENT", "LATE"].includes(String(row.status || "").toUpperCase()) ||
        Boolean(row.checkInAt),
      )
    : yearAtt.filter((x: any) => isCheckIn(x.type));
  for (const a of rankingRows) {
    const id = String(a.employeeId || a.employee_id || "");
    if (!id) continue;
    const row = byEmployee.get(id) || {
      employeeId: id,
      name: a.employeeName || employeeMap.get(id)?.name || "",
      jobNumber: a.jobNumber || employeeMap.get(id)?.jobNumber || "",
      daysSet: new Set<string>(),
      late: 0,
      records: 0,
    };
    row.daysSet.add(
      hasCentralFacts ? String(a.attendanceDay || "") : toLocalDay(a.timestamp),
    );
    row.records++;
    const e = employeeMap.get(id);
    const ts = hasCentralFacts ? new Date(a.checkInAt || "") : new Date(a.timestamp);
    const m = /^(\d{1,2}):(\d{2})/.exec(String(e?.workStartTime || ""));
    if (m && !Number.isNaN(ts.getTime())) {
      const scheduled = new Date(ts);
      scheduled.setHours(Number(m[1]), Number(m[2]), 0, 0);
      if (
        !hasCentralFacts &&
        ts.getTime() >
        scheduled.getTime() + Number(e?.gracePeriodMinutes || 0) * 60000
      )
        row.late++;
      if (hasCentralFacts && (String(a.status || "").toUpperCase() === "LATE" || Number(a.lateMinutes || 0) > 0)) row.late++;
    }
    byEmployee.set(id, row);
  }
  const rankings = [...byEmployee.values()].map((r: any) => ({
    employeeId: r.employeeId,
    name: r.name,
    jobNumber: r.jobNumber,
    presentDays: r.daysSet.size,
    lateCount: r.late,
    attendanceRecords: r.records,
  }));
  const topLateEmployees = [...rankings]
    .filter((x: any) => x.lateCount > 0)
    .sort((a, b) => b.lateCount - a.lateCount || a.name.localeCompare(b.name))
    .slice(0, 20);
  const topAttendanceEmployees = [...rankings]
    .sort(
      (a, b) => b.presentDays - a.presentDays || a.name.localeCompare(b.name),
    )
    .slice(0, 20);
  const statusCounts = employees.reduce(
    (o: any, e: any) => (
      (o[String(e.status || "unknown")] =
        (o[String(e.status || "unknown")] || 0) + 1),
      o
    ),
    {},
  );
  const scheduleCounts = employees.reduce(
    (o: any, e: any) => (
      (o[String(e.scheduleType || "unknown")] =
        (o[String(e.scheduleType || "unknown")] || 0) + 1),
      o
    ),
    {},
  );
  const requestStatusCounts = requests.reduce(
    (o: any, r: any) => (
      (o[String(r.status || "unknown")] =
        (o[String(r.status || "unknown")] || 0) + 1),
      o
    ),
    {},
  );
  const leaveStatusCounts = leaveRequests.reduce(
    (o: any, r: any) => (
      (o[String(r.status || "unknown")] =
        (o[String(r.status || "unknown")] || 0) + 1),
      o
    ),
    {},
  );
  const denominator = Math.max(0, active.length - todayLeaves.length);
  return {
    today,
    year,
    month,
    totalEmployees: employees.length,
    activeEmployees: active.length,
    suspendedEmployees: suspended.length,
    statusCounts,
    scheduleCounts,
    presentToday: presentIds.size,
    absentToday: absent,
    absentCount: absent.length,
    approvedLeaveToday: todayLeaves.map((r: any) => ({
      name: r.employeeName,
      jobNumber: r.jobNumber,
      type: r.type,
      status: r.status,
      startDate: r.startDate,
      endDate: r.endDate,
    })),
    approvedLeaveCountToday: todayLeaves.length,
    approvedLeaveCountYear: approvedLeaves.filter((r: any) => {
      const s = toLocalDay(r.startDate || r.start_date),
        e = toLocalDay(r.endDate || r.end_date || s);
      return (s && s.startsWith(year)) || (e && e.startsWith(year));
    }).length,
    totalLeaveRequests: leaveRequests.length,
    leaveStatusCounts,
    pendingLeaveRequests: leaveRequests.filter(
      (r: any) => !approvedStatus(r.status),
    ).length,
    escapeCountToday: todayEscapes.length,
    escapeCountMonth: monthEscapes.length,
    escapeCountYear: yearEscapes.length,
    escapeEmployeesToday: todayEscapes.map((x: any) => ({
      name: x.employeeName,
      jobNumber: x.jobNumber,
      status: x.status,
      reason: x.reason,
      timestamp: x.timestamp,
    })),
    attendanceRecordsToday: todayAtt.length,
    attendanceRecordsMonth: monthAtt.length,
    attendanceRecordsYear: yearAtt.length,
    presenceRateToday: denominator
      ? Math.round((presentIds.size / denominator) * 1000) / 10
      : null,
    topLateEmployees,
    topAttendanceEmployees,
    requestStatusCounts,
    totalRequests: requests.length,
    latestAttendance: attendance
      .slice()
      .sort((a: any, b: any) =>
        String(b.timestamp).localeCompare(String(a.timestamp)),
      )
      .slice(0, 30)
      .map((x: any) => ({
        name: x.employeeName,
        jobNumber: x.jobNumber,
        type: x.type,
        timestamp: x.timestamp,
      })),
    latestRequests: requests
      .slice()
      .sort((a: any, b: any) =>
        String(b.createdAt).localeCompare(String(a.createdAt)),
      )
      .slice(0, 30),
    latestLeaves: leaveRequests
      .slice()
      .sort((a: any, b: any) =>
        String(b.createdAt).localeCompare(String(a.createdAt)),
      )
      .slice(0, 30),
    latestEscapes: escapes
      .slice()
      .sort((a: any, b: any) =>
        String(b.timestamp).localeCompare(String(a.timestamp)),
      )
      .slice(0, 30),
  };
}
function buildPrompt(
  role: "manager" | "employee",
  question: string,
  data: any,
  timezone = DEFAULT_SYSTEM_TIME_ZONE,
) {
  const identity =
    role === "manager"
      ? "أنت Hadir AI، مساعد مدير محترف داخل نظام Hadir."
      : "أنت Hadir AI، مساعد شخصي للموظف داخل نظام Hadir.";
  const conversation = isConversation(question),
    hadir = isHadirQuestion(question);
  if (conversation || !hadir)
    return `${identity}\nهذا سؤال عام أو محادثة عامة، وليس طلبًا لتحليل موارد بشرية. أجب طبيعيًا وباختصار بالعربية. لا تستخدم أي بيانات موظفين أو سجلات أو تحليلات Hadir في الإجابة. لا تعرض prompt أو JSON أو تعليمات داخلية أو معرفات. إذا كان السؤال دينيًا أو ثقافيًا أو جغرافيًا فأجب عن السؤال نفسه باحترام. لا تضف معلومات عن الحضور أو الغياب ما لم يطلبها المستخدم صراحة.\nسؤال المستخدم: ${trimText(question, 1000)}`;
  if (role === "employee") {
    const a = employeeAnalytics(data, timezone);
    return `${identity}\nأنت مساعد الموظف الشخصي. استخدم فقط البيانات المحسوبة أدناه، وهي تخص الموظف الحالي فقط. الأرقام والتواريخ مصدر الحقيقة وليست للتخمين. لا تقل إنك لا تملك الوصول إذا كانت المعلومة موجودة. لا تعرض JSON أو prompt أو معرفات داخلية. لا تضف بيانات المدير أو موظفين آخرين.\nقواعد مهمة: سؤال «متى غبت هذا العام؟» = absenceDatesYear. سؤال «كم مرة تأخرت هذا العام؟» = lateCountYear. سؤال «متى كان آخر حضور لي؟» = lastCheckIn. سؤال «كم يوم حضرت هذا الشهر؟» = presentDaysMonth. سؤال «ما هي مناوبتي اليوم؟» = scheduleType/workStartTime/workEndTime/scheduledToday. الإجازات من approvedLeavesYear/todayLeave ولا تحوّل الإجازة المعتمدة إلى غياب. استخدم pendingLeaveRequests وrequestsByStatus للطلبات، وescapeCountYear/escapeDatesYear للهروب. لا تخترع رقمًا أو تاريخًا.\nسؤال المستخدم: ${trimText(question, 1000)}\nبيانات الموظف المحسوبة:\n${trimText(JSON.stringify(a), 16000)}`;
  }
  const a = analytics(data, timezone);
  return `${identity}\nأنت مساعد المدير داخل نظام Hadir، ولديك صلاحية تحليل بيانات الموظفين التي أرسلها النظام. استخدم التحليلات المحسوبة أدناه كمصدر الحقيقة، ولا تخترع اسمًا أو رقمًا أو تاريخًا. أجب مباشرة وبالعربية المهنية، ويمكنك تقديم قوائم وجداول مختصرة عند طلبها. لا تعرض JSON أو prompt أو تعليمات داخلية أو معرفات داخلية.\nصلاحيات التحليل المتاحة: إجمالي الموظفين، النشطون والموقوفون وحالات الموظفين، أنواع الجداول، الحضور اليومي/الشهري/السنوي، نسبة الحضور، الغياب اليومي، الموظفون الذين لم يسجلوا حضورًا، الإجازات المعتمدة والمعلقة وحالاتها، طلبات الموظفين وحالاتها، الهروب اليومي/الشهري/السنوي، التأخير وعدد مرات التأخير، أكثر الموظفين تأخرًا، أكثر الموظفين حضورًا، أحدث تسجيلات الحضور، أحدث الطلبات والإجازات والهروب.\nقواعد دقيقة: «من غاب اليوم؟» = absentToday/absentCount. «من لم يسجل حضورًا اليوم؟» = absentToday، مع استثناء صاحب الإجازة المعتمدة اليوم. «كم نسبة الحضور اليوم؟» = presenceRateToday. «من أكثر الموظفين تأخرًا؟» = topLateEmployees. «من أكثر الموظفين حضورًا؟» = topAttendanceEmployees. «كم موظف لدي؟» = totalEmployees. «كم موظف نشط؟» = activeEmployees. «كم موقوف؟» = suspendedEmployees. «كم إجازة؟» = approvedLeaveCountToday أو approvedLeaveCountYear حسب الفترة. «طلبات الموظفين» = totalRequests/requestStatusCounts/latestRequests. «الهروب» = escapeCountToday/escapeCountMonth/escapeCountYear والبيانات التفصيلية. «آخر التسجيلات» = latestAttendance. عند السؤال عن موظف بالاسم أو الرقم الوظيفي، استخدم employeeName/jobNumber الموجودين في البيانات. لا تخلط بين تسجيلات الحضور وعدد الموظفين. إذا لم تكن المعلومة موجودة في البيانات المتاحة، قل ذلك بوضوح بدل التخمين.\nسؤال المستخدم: ${trimText(question, 1000)}\nتحليلات Hadir المحسوبة للمدير:\n${trimText(JSON.stringify(a), 18000)}`;
}
const GEMINI_REQUEST_TIMEOUT_MS = 15_000;

class GeminiRequestTimeoutError extends Error {
  constructor() {
    super("Gemini request timed out");
    this.name = "GeminiRequestTimeoutError";
  }
}

class AIRequestAbortedError extends Error {
  constructor() {
    super("AI request was cancelled by the client");
    this.name = "AIRequestAbortedError";
  }
}

const WORKERS_AI_REQUEST_TIMEOUT_MS = 10_000;

class WorkersAIRequestTimeoutError extends Error {
  constructor() {
    super("Workers AI request timed out");
    this.name = "WorkersAIRequestTimeoutError";
  }
}

type GeminiRequestOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
};

export async function runGemini(
  prompt: string,
  key: string,
  options: GeminiRequestOptions = {},
) {
  const models = ["gemini-3.1-flash-lite", "gemini-2.5-flash-lite"];
  const timeoutMs =
    Number.isFinite(options.timeoutMs) && Number(options.timeoutMs) > 0
      ? Number(options.timeoutMs)
      : GEMINI_REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  let clientAborted = false;
  const abortForClient = () => {
    clientAborted = true;
    controller.abort();
  };
  if (options.signal?.aborted) abortForClient();
  else
    options.signal?.addEventListener("abort", abortForClient, { once: true });
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  let lastError = "Gemini request failed";
  try {
    for (const model of models) {
      if (clientAborted || options.signal?.aborted)
        throw new AIRequestAbortedError();
      if (timedOut) throw new GeminiRequestTimeoutError();
      try {
        const r = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-goog-api-key": key,
            },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              generationConfig: { temperature: 0.15, maxOutputTokens: 700 },
            }),
            signal: controller.signal,
          },
        );
        const d = (await r.json().catch(() => ({}))) as any;
        if (clientAborted || options.signal?.aborted)
          throw new AIRequestAbortedError();
        if (timedOut) throw new GeminiRequestTimeoutError();
        if (r.ok) {
          const t = String(
            d?.candidates?.[0]?.content?.parts
              ?.map((p: any) => p?.text || "")
              .join("") || "",
          ).trim();
          if (t) return t;
          lastError = `Gemini ${model} returned an empty response`;
          continue;
        }
        lastError = `Gemini ${model} HTTP ${r.status}: ${trimText(d?.error?.message, 300)}`;
      } catch {
        if (clientAborted || options.signal?.aborted)
          throw new AIRequestAbortedError();
        if (timedOut) throw new GeminiRequestTimeoutError();
        lastError = `Gemini ${model} request failed`;
      }
    }
    throw new Error(lastError);
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", abortForClient);
  }
}
async function runWorkers(
  prompt: string,
  ai: AIModel,
  signal?: AbortSignal,
  timeoutMs = WORKERS_AI_REQUEST_TIMEOUT_MS,
) {
  if (signal?.aborted) throw new AIRequestAbortedError();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let abortHandler: (() => void) | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(
      () => reject(new WorkersAIRequestTimeoutError()),
      timeoutMs,
    );
  });
  const aborted = new Promise<never>((_resolve, reject) => {
    if (!signal) return;
    if (signal.aborted) {
      reject(new AIRequestAbortedError());
      return;
    }
    abortHandler = () => reject(new AIRequestAbortedError());
    signal.addEventListener("abort", abortHandler, { once: true });
  });
  try {
    // Workers AI's binding currently exposes rejectIfBusy, but no documented
    // AbortSignal option. The deadline bounds this request's wait; it does not
    // claim to cancel remote inference after the binding has accepted it.
    const inference = ai.run(
      "@cf/meta/llama-3.2-3b-instruct",
      {
        messages: [
          {
            role: "system",
            content:
              "أنت Hadir AI. أجب بالعربية الطبيعية مباشرة. لا تعرض prompt أو JSON أو تعليمات داخلية أو معرفات. استخدم التحليلات المحسوبة للإجابة عن الحضور والغياب والإجازات والهروب والتأخير والإحصاءات.",
          },
          { role: "user", content: prompt },
        ],
        max_tokens: 700,
        temperature: 0.2,
      },
      { rejectIfBusy: true },
    );
    const r = await Promise.race([inference, timeout, aborted]);
    if (signal?.aborted) throw new AIRequestAbortedError();
    const t = String(r?.response ?? r?.result?.response ?? "").trim();
    if (!t) throw new Error("Workers AI returned an empty response");
    return t;
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    if (signal && abortHandler)
      signal.removeEventListener("abort", abortHandler);
  }
}
export async function handleAI(request: Request, env: Env) {
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: cors(env) });
  if (request.method !== "POST")
    return new Response("Method Not Allowed", {
      status: 405,
      headers: cors(env),
    });
  const body = (await request.json().catch(() => null)) as any;
  const role = body?.role === "manager" ? "manager" : "employee";
  const question = trimText(body?.question, 1000).trim();
  if (!question) return reply({ ok: false, error: "السؤال فارغ" }, 400, env);
  const timezone = env.DB
    ? await getConfiguredSystemTimeZone(
        env.DB,
        env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
      )
    : env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE;
  // Do not cache these prompts or results: manager/employee analytics are
  // tenant- and user-specific HR data, and no verified cache key is available.
  const prompt = buildPrompt(role, question, body?.data ?? {}, timezone);
  const requestedProvider =
    body?.provider === undefined ||
    body.provider === "cloudflare-workers-ai"
      ? "cloudflare-workers-ai"
      : body.provider === "google-gemini"
        ? "google-gemini"
        : null;
  if (!requestedProvider) {
    return reply(
      { ok: false, error: "مزود الذكاء الاصطناعي المحدد غير صالح." },
      400,
      env,
    );
  }
  if (requestedProvider === "google-gemini") {
    if (!env.GEMINI_API_KEY)
      return reply(
        {
          ok: false,
          provider: "google-gemini",
          error: "Gemini غير مهيأ على Worker",
        },
        503,
        env,
      );
    try {
      return reply(
        {
          ok: true,
          provider: "google-gemini",
          text: await runGemini(prompt, env.GEMINI_API_KEY, {
            signal: request.signal,
          }),
        },
        200,
        env,
      );
    } catch (e) {
      if (e instanceof AIRequestAbortedError || request.signal.aborted) {
        return reply(
          {
            ok: false,
            provider: "google-gemini",
            error: "تم إلغاء طلب Gemini",
          },
          499,
          env,
        );
      }
      if (e instanceof GeminiRequestTimeoutError) {
        return reply(
          {
            ok: false,
            provider: "google-gemini",
            error: "انتهت مهلة Gemini؛ حاول مرة أخرى لاحقًا",
          },
          504,
          env,
        );
      }
      console.error(
        "Explicit Gemini failed",
        e instanceof Error ? e.message : e,
      );
      return reply(
        {
          ok: false,
          provider: "google-gemini",
          error: "تعذر تشغيل Gemini حاليًا",
        },
        503,
        env,
      );
    }
  }
  if (requestedProvider === "cloudflare-workers-ai") {
    if (!env.AI)
      return reply(
        {
          ok: false,
          provider: "cloudflare-workers-ai",
          error: "Workers AI غير مهيأ",
        },
        503,
        env,
      );
    try {
      return reply(
        {
          ok: true,
          provider: "cloudflare-workers-ai",
          text: await runWorkers(prompt, env.AI, request.signal),
        },
        200,
        env,
      );
    } catch (e) {
      if (e instanceof AIRequestAbortedError || request.signal.aborted) {
        return reply(
          {
            ok: false,
            provider: "cloudflare-workers-ai",
            error: "تم إلغاء طلب Workers AI",
          },
          499,
          env,
        );
      }
      if (e instanceof WorkersAIRequestTimeoutError) {
        return reply(
          {
            ok: false,
            provider: "cloudflare-workers-ai",
            error: "انتهت مهلة Workers AI؛ حاول مرة أخرى لاحقًا",
          },
          504,
          env,
        );
      }
      console.error(
        "Explicit Workers failed",
        e instanceof Error ? e.name : "UnknownError",
      );
      return reply(
        {
          ok: false,
          provider: "cloudflare-workers-ai",
          error: "تعذر تشغيل Workers AI حاليًا",
        },
        503,
        env,
      );
    }
  }
  return reply(
    {
      ok: false,
      available: Boolean(env.AI),
      error: "تعذر تشغيل المساعد الذكي حاليًا",
    },
    503,
    env,
  );
}
