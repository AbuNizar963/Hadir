/**
 * Time evaluation: turns paired shifts into auditable minute buckets.
 *
 * Every result carries the engine version, policy version, timezone, the event
 * ids and correction ids used, plus an inputs hash, so a recomputation can be
 * compared with the previous version instead of silently overwriting history.
 */
import {
  ENGINE_VERSION,
  CONTRACT_VERSION,
  type AttendanceException,
  type AttendancePolicy,
  type DayStatusRow,
  type EvaluationMinutes,
  type EvaluationStatus,
  type ShiftEvaluation,
  type ShiftOccurrence,
  type ShiftRecord,
} from "./types";
import {
  dayKey,
  holidayMinutes,
  minutesBetween,
  nightMinutes,
  roundMinutes,
} from "./time";

export type EvaluationContext = {
  policy: AttendancePolicy;
  asOf: Date;
  timezone: string;
  holidayDates?: ReadonlySet<string>;
  leaveDays?: ReadonlySet<string>;
  approvedLeaveIntervals?: ReadonlyArray<{ startAt: string; endAt: string }>;
  approvedEarlyCheckoutMinutes?: number;
  timezoneChangeId?: string | null;
  employeeName?: string;
  jobNumber?: string;
  employeeStatus?: "active" | "suspended" | "terminated";
};

const emptyMinutes = (): EvaluationMinutes => ({
  scheduled: 0,
  actual: 0,
  expected: 0,
  estimated: 0,
  approved: 0,
  payable: 0,
  late: 0,
  earlyLeave: 0,
  overtime: 0,
  night: 0,
  holiday: 0,
});

export function emptyEvaluationMinutes(): EvaluationMinutes {
  return emptyMinutes();
}

export function addMinutes(target: EvaluationMinutes, source: EvaluationMinutes): EvaluationMinutes {
  const keys = Object.keys(target) as (keyof EvaluationMinutes)[];
  for (const key of keys) target[key] += source[key];
  return target;
}

/** Stable FNV-1a hash so both platforms can produce identical input hashes. */
export function inputsHash(parts: string[]): string {
  let hash = 0x811c9dc5;
  for (const part of parts) {
    for (let index = 0; index < part.length; index += 1) {
      hash ^= part.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
    hash ^= 0x1f;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function exception(
  code: string,
  severity: AttendanceException["severity"],
  message: string,
  eventIds: string[],
  minutes?: number,
): AttendanceException {
  return { code, severity, message, eventIds, ...(minutes === undefined ? {} : { minutes }) };
}

function onLeaveDay(occurrence: ShiftOccurrence, context: EvaluationContext): boolean {
  return !!context.leaveDays?.has(occurrence.date);
}

function mergeLeaveIntervals(
  shiftStart: number,
  shiftEnd: number,
  intervals: EvaluationContext["approvedLeaveIntervals"],
): Array<{ start: number; end: number }> {
  const clipped = (intervals || [])
    .map((interval) => ({
      start: Math.max(shiftStart, Date.parse(interval.startAt)),
      end: Math.min(shiftEnd, Date.parse(interval.endAt)),
    }))
    .filter((interval) =>
      Number.isFinite(interval.start) &&
      Number.isFinite(interval.end) &&
      interval.end > interval.start,
    )
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const interval of clipped) {
    const previous = merged[merged.length - 1];
    if (previous && interval.start <= previous.end) {
      previous.end = Math.max(previous.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged;
}

function onHolidayDay(occurrence: ShiftOccurrence, context: EvaluationContext): boolean {
  return !!context.holidayDates?.has(dayKey(occurrence.start, context.timezone));
}

function isBlocking(exceptions: AttendanceException[]): boolean {
  return exceptions.some((item) => item.severity === "BLOCKING");
}

export function evaluateShift(
  shift: ShiftRecord,
  occurrence: ShiftOccurrence,
  context: EvaluationContext,
): ShiftEvaluation {
  const { policy, asOf, timezone } = context;
  const reasons: string[] = [];
  const start = new Date(shift.scheduledStart);
  const end = new Date(shift.scheduledEnd);
  const actualStart = shift.actualStart ? new Date(shift.actualStart) : null;
  const actualEnd = shift.actualEnd ? new Date(shift.actualEnd) : null;
  const day = occurrence.date;
  const shiftLocalDay = dayKey(start, timezone);
  const leaveRanges = mergeLeaveIntervals(
    start.getTime(),
    end.getTime(),
    context.approvedLeaveIntervals,
  );
  const leaveMinutes = leaveRanges.reduce(
    (total, range) => total + Math.round((range.end - range.start) / 60_000),
    0,
  );
  const onLeave =
    context.leaveDays?.has(shiftLocalDay) === true ||
    leaveMinutes >= Math.max(1, occurrence.scheduledMinutes);
  const exceptions = [...shift.exceptions].filter((item) =>
    onLeave || onHolidayDay(occurrence, context)
      ? item.code !== "MISSING_CHECK_IN" && item.code !== "ABSENT_NO_APPROVED_REASON"
      : true,
  );
  const onHoliday = context.holidayDates?.has(shiftLocalDay) || false;
  const flexible = occurrence.schedule.kind === "FLEXIBLE";

  const minutes = emptyMinutes();
  minutes.scheduled = shift.status === "NO_SHOW" || shift.status === "SCHEDULED" ? occurrence.scheduledMinutes : occurrence.scheduledMinutes;
  minutes.expected = onLeave
    ? 0
    : Math.max(0, minutes.scheduled - leaveMinutes);
  minutes.actual = shift.status === "COMPLETE" || shift.status === "INVALID" ? shift.workedMinutes : 0;

  if (shift.status === "OPEN" || shift.status === "MISSING_CHECK_OUT" || shift.status === "OVERDUE_OPEN_SHIFT") {
    const projectedEnd = asOf.getTime();
    minutes.estimated = actualStart
      ? Math.max(0, Math.round((Math.min(projectedEnd, end.getTime() + policy.maximumOvertimeMinutes * 60_000) - actualStart.getTime()) / 60_000) - shift.unpaidBreakMinutes)
      : 0;
    minutes.actual = 0;
    reasons.push("الساعات المعروضة لحالة المناوبة المفتوحة تقديرية وليست ساعات معتمدة.");
  } else {
    minutes.estimated = minutes.actual;
  }

  const leaveAtShiftStart = leaveRanges.find(
    (range) => range.start <= start.getTime() && range.end > start.getTime(),
  );
  const expectedStart = leaveAtShiftStart
    ? new Date(leaveAtShiftStart.end)
    : start;
  const leaveAtShiftEnd = [...leaveRanges].reverse().find(
    (range) => range.start < end.getTime() && range.end >= end.getTime(),
  );
  const expectedEnd = leaveAtShiftEnd
    ? new Date(leaveAtShiftEnd.start)
    : end;
  if (actualStart && !flexible) {
    minutes.late = Math.max(0, minutesBetween(expectedStart, actualStart) - Math.max(0, policy.graceMinutes));
  }
  if (actualEnd) {
    const early = Math.max(
      0,
      minutesBetween(actualEnd, expectedEnd) - Math.max(0, policy.earlyLeaveGraceMinutes) - Math.max(0, context.approvedEarlyCheckoutMinutes || 0),
    );
    minutes.earlyLeave = early;
    const overtime = Math.max(
      0,
      minutesBetween(end, actualEnd) - Math.max(0, policy.overtimeGraceMinutes),
    );
    minutes.overtime =
      overtime >= Math.max(0, policy.minimumOvertimeMinutes)
        ? Math.min(overtime, Math.max(0, policy.maximumOvertimeMinutes))
        : 0;
    minutes.night = nightMinutes(actualStart!, actualEnd, timezone, policy.nightWindow);
    minutes.holiday = holidayMinutes(
      actualStart!,
      actualEnd,
      timezone,
      context.holidayDates || new Set<string>(),
    );
  }

  let status: EvaluationStatus;
  if (onLeave) status = "LEAVE";
  else if (onHoliday && !actualStart) status = "HOLIDAY";
  else if (shift.status === "NO_SHOW") status = "ABSENT";
  else if (shift.status === "SCHEDULED") status = "NOT_STARTED";
  else if (shift.status === "INVALID") status = "INVALID";
  else if (shift.status === "OPEN" || shift.status === "MISSING_CHECK_OUT" || shift.status === "OVERDUE_OPEN_SHIFT") status = "OPEN_SHIFT";
  else if (minutes.late > 0) status = "LATE";
  else status = "PRESENT";

  if (context.employeeStatus && context.employeeStatus !== "active") {
    exceptions.push(
      exception("EMPLOYEE_NOT_ACTIVE", "BLOCKING", "الموظف غير نشط في تاريخ المناوبة", [], undefined),
    );
    // A suspended or terminated employee is not an absence; keep the
    // scheduled occurrence visible without charging an unexcused absence.
    if (status === "ABSENT" || status === "NOT_STARTED") status = "INVALID";
  }

  if (leaveMinutes > 0 && !onLeave) {
    reasons.push(`إجازة جزئية معتمدة بواقع ${leaveMinutes} دقيقة، وتم تخفيض الوقت المتوقع وفق فترتها.`);
  }
  if (minutes.late > 0) {
    exceptions.push(exception("LATE_ARRIVAL", "INFO", `تأخر ${minutes.late} دقيقة عن بداية المناوبة`, shift.eventIds, minutes.late));
    reasons.push(`تأخر ${minutes.late} دقيقة بعد احتساب السماح ${policy.graceMinutes} دقيقة.`);
  }
  if (minutes.earlyLeave > 0) {
    exceptions.push(exception("EARLY_LEAVE", "INFO", `انصراف مبكر ${minutes.earlyLeave} دقيقة`, shift.eventIds, minutes.earlyLeave));
    reasons.push(`انصراف مبكر ${minutes.earlyLeave} دقيقة قبل نهاية المناوبة.`);
  }
  if (minutes.overtime > 0) {
    exceptions.push(exception("OVERTIME", "INFO", `عمل إضافي ${minutes.overtime} دقيقة`, shift.eventIds, minutes.overtime));
    reasons.push(`عمل إضافي ${minutes.overtime} دقيقة بعد احتساب سماح ${policy.overtimeGraceMinutes} دقيقة.`);
  }
  if (minutes.night > 0) {
    exceptions.push(exception("NIGHT_WORK", "INFO", `عمل ليلي ${minutes.night} دقيقة`, shift.eventIds, minutes.night));
  }
  if (minutes.holiday > 0) {
    exceptions.push(exception("HOLIDAY_WORK", "INFO", `عمل في عطلة رسمية ${minutes.holiday} دقيقة`, shift.eventIds, minutes.holiday));
  }
  if (status === "ABSENT" && !onLeave) {
    exceptions.push(exception("ABSENT_NO_APPROVED_REASON", "WARNING", "غياب دون إجازة أو استئذان معتمد", [], undefined));
  }

  const blocking = isBlocking(exceptions) || status === "ABSENT" || status === "INVALID";
  minutes.approved =
    policy.autoApprove && !blocking && shift.status !== "SCHEDULED" && shift.status !== "OPEN" && shift.status !== "MISSING_CHECK_OUT" && shift.status !== "OVERDUE_OPEN_SHIFT"
      ? minutes.actual
      : 0;
  minutes.payable = roundMinutes(minutes.approved, policy.rounding.mode, policy.rounding.stepMinutes);
  if (policy.rounding.mode === "NEAREST" && policy.rounding.stepMinutes > 1) {
    reasons.push(`تم تقريب الساعات القابلة للدفع إلى أقرب ${policy.rounding.stepMinutes} دقيقة وفق السياسة ${policy.version}.`);
  }
  reasons.push(`المناوبة المجدولة ${shiftLocalDay} من ${start.toISOString()} إلى ${end.toISOString()} (${timezone}).`);

  const hash = inputsHash([
    shift.shiftId,
    shift.scheduledStart,
    shift.scheduledEnd,
    shift.actualStart || "",
    shift.actualEnd || "",
    shift.status,
    String(shift.workedMinutes),
    String(shift.breakMinutes),
    String(shift.paidBreakMinutes),
    String(shift.unpaidBreakMinutes),
    ...shift.eventIds,
    occurrence.scheduleAssignmentId,
    JSON.stringify(occurrence.schedule),
    occurrence.timezone,
    context.timezoneChangeId || "",
    context.employeeStatus || "",
    policy.version,
    String(policy.graceMinutes),
    String(policy.earlyLeaveGraceMinutes),
    String(policy.overtimeGraceMinutes),
    String(policy.minimumOvertimeMinutes),
    String(policy.maximumOvertimeMinutes),
    String(policy.absenceAfterMinutes),
    String(policy.maxShiftMinutes),
    policy.autoApprove ? "AUTO_APPROVE" : "MANUAL_APPROVAL",
    JSON.stringify(policy.rounding),
    JSON.stringify(policy.nightWindow),
    onHoliday ? "HOLIDAY" : "NO_HOLIDAY",
    String(context.approvedEarlyCheckoutMinutes || 0),
    onLeave ? "FULL_LEAVE" : "NO_FULL_LEAVE",
    ...leaveRanges.flatMap((range) => [String(range.start), String(range.end)]),
    policy.version,
    ENGINE_VERSION,
  ]);

  return {
    contractVersion: CONTRACT_VERSION,
    engineVersion: ENGINE_VERSION,
    policyVersion: policy.version,
    employeeId: shift.employeeId,
    shiftId: shift.shiftId,
    scheduleAssignmentId: shift.scheduleAssignmentId,
    timezone,
    evaluatedAsOf: asOf.toISOString(),
    scheduledStart: shift.scheduledStart,
    scheduledEnd: shift.scheduledEnd,
    actualStart: shift.actualStart,
    actualEnd: shift.actualEnd,
    status,
    shiftStatus: shift.status,
    minutes,
    exceptions,
    provenance: {
      eventIds: [...shift.eventIds],
      correctionIds: [],
      timezoneChangeId: context.timezoneChangeId || null,
      inputsHash: hash,
      computedAt: asOf.toISOString(),
    },
    reasons,
  };
}

const statusPriority: Record<EvaluationStatus, number> = {
  INVALID: 9,
  ABSENT: 8,
  OPEN_SHIFT: 7,
  LATE: 6,
  PRESENT: 5,
  HOLIDAY: 4,
  LEAVE: 3,
  NOT_STARTED: 2,
  REST: 1,
};

export function combineEvaluations(
  employee: { id: string; name: string; jobNumber: string },
  day: string,
  evaluations: ShiftEvaluation[],
): DayStatusRow {
  const minutes = emptyMinutes();
  const exceptions = new Set<string>();
  for (const evaluation of evaluations) {
    addMinutes(minutes, evaluation.minutes);
    for (const item of evaluation.exceptions) exceptions.add(item.code);
  }
  let status: EvaluationStatus = evaluations.length ? "PRESENT" : "REST";
  for (const evaluation of evaluations) {
    if (statusPriority[evaluation.status] > statusPriority[status]) status = evaluation.status;
  }
  const actualStarts = evaluations
    .map((item) => item.actualStart)
    .filter((value): value is string => Boolean(value))
    .sort((left, right) => Date.parse(left) - Date.parse(right));
  const actualEnds = evaluations
    .map((item) => item.actualEnd)
    .filter((value): value is string => Boolean(value))
    .sort((left, right) => Date.parse(left) - Date.parse(right));
  const scheduledStarts = evaluations
    .map((item) => item.scheduledStart)
    .filter((value): value is string => Boolean(value))
    .sort((left, right) => Date.parse(left) - Date.parse(right));
  const scheduledEnds = evaluations
    .map((item) => item.scheduledEnd)
    .filter((value): value is string => Boolean(value))
    .sort((left, right) => Date.parse(right) - Date.parse(left));
  return {
    employeeId: employee.id,
    employeeName: employee.name,
    jobNumber: employee.jobNumber,
    attendanceDay: day,
    status,
    scheduled: evaluations.length > 0,
    actualStart: actualStarts[0] || null,
    actualEnd: actualEnds[actualEnds.length - 1] || null,
    scheduledStart: scheduledStarts[0] || null,
    scheduledEnd: scheduledEnds[0] || null,
    minutes,
    exceptions: [...exceptions].sort(),
    shiftIds: evaluations.map((item) => item.shiftId),
  };
}

export function shiftBelongsToDay(shift: ShiftRecord, day: string, timezone: string): boolean {
  return shift.calendarDays.includes(day) || dayKey(shift.scheduledStart, timezone) === day;
}
