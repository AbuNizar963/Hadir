/**
 * Effective-dated schedules and shift occurrence expansion.
 *
 * A schedule assignment is valid for a local date range. Expanding a range
 * never re-interprets the past with a newer assignment: each occurrence keeps
 * the assignment that was effective on its start date.
 */
import {
  addDays,
  daysBetween,
  isDateKey,
  localDateTimeToInstant,
  parseTimeOfDay,
  weekdayOf,
  type LocalResolution,
} from "./time";
import type {
  RotationRule,
  ScheduleAssignment,
  ShiftOccurrence,
  WorkSchedule,
} from "./types";

export type { ShiftOccurrence };

export type ScheduleIssue = {
  code: string;
  message: string;
  severity: "ERROR" | "WARNING";
};

const MAX_SHIFT_MINUTES = 7 * 24 * 60;

function isTime(value: unknown): boolean {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || ""));
  if (!match) return false;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

function positiveInteger(value: unknown, fallback: number): number {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

export type RotationAttendanceDefaults = {
  dailyAttendanceEnabled?: boolean | number | null;
  dailyAttendanceTime?: string | null;
  dailyAttendanceGraceMinutes?: number | null;
};

/**
 * Build a complete, immutable attendance snapshot before it is persisted.
 * Explicit schedule values win; omitted values are copied from the employee's
 * current settings at assignment time. Safe defaults are only used by internal
 * callers that do not have an employee settings record.
 */
export function normalizeScheduleForAssignment(
  schedule: WorkSchedule,
  defaults: RotationAttendanceDefaults = {},
): WorkSchedule {
  if (schedule?.kind !== "ROTATION" || !schedule.rotation) return schedule;

  const rotation = schedule.rotation;
  const hasOwn = (key: keyof typeof rotation) =>
    Object.prototype.hasOwnProperty.call(rotation, key);
  const hasDefault = (key: keyof RotationAttendanceDefaults) =>
    Object.prototype.hasOwnProperty.call(defaults, key);

  // Never infer an employee's attendance policy from an absent database value.
  // The API must supply a complete employee snapshot when the schedule omits it.
  if (
    typeof rotation.dailyAttendanceEnabled !== "boolean" &&
    !hasDefault("dailyAttendanceEnabled")
  ) {
    throw new Error("ROTATION_DAILY_ATTENDANCE_DEFAULTS_MISSING");
  }
  if (
    !hasOwn("dailyAttendanceGraceMinutes") &&
    !hasDefault("dailyAttendanceGraceMinutes")
  ) {
    throw new Error("ROTATION_DAILY_ATTENDANCE_DEFAULTS_MISSING");
  }
  if (!hasOwn("dailyAttendanceTime") && !hasDefault("dailyAttendanceTime")) {
    throw new Error("ROTATION_DAILY_ATTENDANCE_DEFAULTS_MISSING");
  }

  const dailyAttendanceEnabled =
    typeof rotation.dailyAttendanceEnabled === "boolean"
      ? rotation.dailyAttendanceEnabled
      : Number(defaults.dailyAttendanceEnabled) === 1;
  const dailyAttendanceGraceMinutes = hasOwn("dailyAttendanceGraceMinutes")
    ? Number(rotation.dailyAttendanceGraceMinutes)
    : Number(defaults.dailyAttendanceGraceMinutes);
  const dailyAttendanceTime = hasOwn("dailyAttendanceTime")
    ? rotation.dailyAttendanceTime ?? null
    : defaults.dailyAttendanceTime ?? null;

  return {
    ...schedule,
    rotation: {
      ...rotation,
      dailyAttendanceEnabled,
      dailyAttendanceTime,
      dailyAttendanceGraceMinutes,
    },
  };
}

export function validateSchedule(schedule: WorkSchedule): ScheduleIssue[] {
  const issues: ScheduleIssue[] = [];
  if (!["FIXED", "FLEXIBLE", "ROTATION", "SPLIT", "ON_CALL"].includes(schedule.kind)) {
    issues.push({ code: "SCHEDULE_KIND_INVALID", message: "نوع الجدول غير معروف", severity: "ERROR" });
  }
  if (schedule.timezone) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: schedule.timezone }).format(new Date(0));
    } catch {
      issues.push({
        code: "SCHEDULE_TIMEZONE_INVALID",
        message: "المنطقة الزمنية المحددة في الجدول غير صالحة",
        severity: "ERROR",
      });
    }
  }
  if (!Array.isArray(schedule.workDays) || schedule.workDays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    issues.push({ code: "SCHEDULE_WORK_DAYS_INVALID", message: "أيام العمل يجب أن تكون بين 0 و6", severity: "ERROR" });
  }
  if (schedule.kind === "ROTATION") {
    const rotation = schedule.rotation;
    if (!rotation) {
      issues.push({ code: "ROTATION_MISSING", message: "إعداد دورة التناوب مطلوب", severity: "ERROR" });
    } else {
      if (!isDateKey(rotation.anchorDate)) {
        issues.push({ code: "ROTATION_ANCHOR_INVALID", message: "تاريخ بداية التناوب غير صالح", severity: "ERROR" });
      }
      if (!Number.isInteger(rotation.onDays) || rotation.onDays < 1) {
        issues.push({ code: "ROTATION_ON_INVALID", message: "أيام العمل في التناوب يجب أن تكون 1 على الأقل", severity: "ERROR" });
      }
      if (!Number.isInteger(rotation.offDays) || rotation.offDays < 0) {
        issues.push({ code: "ROTATION_OFF_INVALID", message: "أيام الراحة في التناوب غير صالحة", severity: "ERROR" });
      }
      if (!isTime(rotation.startTime)) {
        issues.push({ code: "ROTATION_TIME_INVALID", message: "وقت بدء المناوبة غير صالح", severity: "ERROR" });
      }
      if (
        !Number.isInteger(rotation.shiftDurationMinutes) ||
        rotation.shiftDurationMinutes <= 0 ||
        rotation.shiftDurationMinutes > MAX_SHIFT_MINUTES
      ) {
        issues.push({ code: "ROTATION_DURATION_INVALID", message: "مدة مناوبة التناوب غير صالحة", severity: "ERROR" });
      }
      if (typeof rotation.dailyAttendanceEnabled !== "boolean") {
        issues.push({ code: "ROTATION_DAILY_ATTENDANCE_FLAG_INVALID", message: "حالة الحضور اليومي في نسخة المناوبة غير محددة", severity: "ERROR" });
      }
      if (
        !Number.isInteger(rotation.dailyAttendanceGraceMinutes) ||
        Number(rotation.dailyAttendanceGraceMinutes) < 0 ||
        Number(rotation.dailyAttendanceGraceMinutes) > 180
      ) {
        issues.push({ code: "ROTATION_DAILY_ATTENDANCE_GRACE_INVALID", message: "سماحية الحضور اليومي في نسخة المناوبة غير صالحة", severity: "ERROR" });
      }
      if (
        rotation.dailyAttendanceTime != null &&
        !isTime(rotation.dailyAttendanceTime)
      ) {
        issues.push({ code: "ROTATION_DAILY_ATTENDANCE_TIME_INVALID", message: "وقت الحضور اليومي في نسخة المناوبة غير صالح", severity: "ERROR" });
      }
      if (rotation.dailyAttendanceEnabled === true && !isTime(rotation.dailyAttendanceTime)) {
        issues.push({ code: "ROTATION_DAILY_ATTENDANCE_TIME_REQUIRED", message: "وقت الحضور اليومي مطلوب عند تفعيل الحضور اليومي", severity: "ERROR" });
      }
    }
  } else {
    if (!Array.isArray(schedule.segments) || schedule.segments.length === 0) {
      issues.push({ code: "SEGMENTS_MISSING", message: "يجب تعريف فترة دوام واحدة على الأقل", severity: "ERROR" });
    }
    const segmentRanges: Array<{ start: number; end: number; index: number }> = [];
    for (const [index, segment] of (schedule.segments || []).entries()) {
      if (!isTime(segment.start)) {
        issues.push({ code: "SEGMENT_START_INVALID", message: "وقت بداية الفترة غير صالح", severity: "ERROR" });
        continue;
      }

      const rawDayOffset = segment.dayOffset == null ? 0 : Number(segment.dayOffset);
      const validDayOffset =
        Number.isInteger(rawDayOffset) && rawDayOffset >= 0 && rawDayOffset <= 31;
      if (!validDayOffset) {
        issues.push({
          code: "SEGMENT_DAY_OFFSET_INVALID",
          message: "إزاحة يوم بداية الفترة يجب أن تكون عدداً صحيحاً بين 0 و31",
          severity: "ERROR",
        });
      }

      const safeDayOffset = validDayOffset ? rawDayOffset : 0;
      const startParts = segment.start.split(":").map(Number);
      const startClockMinutes = startParts[0] * 60 + startParts[1];
      const start = safeDayOffset * 24 * 60 + startClockMinutes;
      const durationProvided = segment.durationMinutes != null;
      const duration = Number(segment.durationMinutes);
      const hasDuration = durationProvided &&
        Number.isInteger(duration) &&
        duration > 0 &&
        duration <= MAX_SHIFT_MINUTES;

      if (durationProvided && !hasDuration) {
        issues.push({
          code: "SEGMENT_DURATION_INVALID",
          message: "مدة الفترة يجب أن تكون عدداً صحيحاً موجباً ولا تتجاوز الحد الأقصى",
          severity: "ERROR",
        });
      }
      if (!hasDuration && !isTime(segment.end)) {
        issues.push({ code: "SEGMENT_END_INVALID", message: "وقت نهاية الفترة أو مدتها مطلوب", severity: "ERROR" });
      }

      let end: number | null = null;
      if (hasDuration) {
        end = start + duration;
      } else if (isTime(segment.end)) {
        const endParts = segment.end.split(":").map(Number);
        const endClockMinutes = endParts[0] * 60 + endParts[1];
        const endDayOffset = safeDayOffset + (endClockMinutes <= startClockMinutes ? 1 : 0);
        end = endDayOffset * 24 * 60 + endClockMinutes;
      }

      if (end != null && end > start) {
        segmentRanges.push({ start, end, index });
      }

      const breakMinutes = Number(segment.breakMinutes ?? 0);
      if (
        !Number.isInteger(breakMinutes) ||
        breakMinutes < 0 ||
        breakMinutes > (end != null ? end - start : 24 * 60)
      ) {
        issues.push({ code: "SEGMENT_BREAK_INVALID", message: "مدة الاستراحة غير صالحة أو أكبر من مدة الفترة", severity: "ERROR" });
      }
      if (segment.paidBreak != null && typeof segment.paidBreak !== "boolean") {
        issues.push({ code: "SEGMENT_PAID_BREAK_INVALID", message: "إعداد الاستراحة المدفوعة غير صالح", severity: "ERROR" });
      }
    }

    segmentRanges.sort((a, b) => a.start - b.start || a.end - b.end);
    for (let index = 1; index < segmentRanges.length; index += 1) {
      const previous = segmentRanges[index - 1];
      const current = segmentRanges[index];
      if (current.start < previous.end) {
        issues.push({
          code: "SEGMENTS_OVERLAP",
          message: `تتداخل فترة الدوام رقم ${previous.index + 1} مع الفترة رقم ${current.index + 1}`,
          severity: "ERROR",
        });
      }
    }
  }
  if (schedule.kind === "FLEXIBLE") {
    if (!schedule.flexible || !(Number(schedule.flexible.requiredMinutes) > 0)) {
      issues.push({ code: "FLEXIBLE_REQUIRED_INVALID", message: "الساعات المطلوبة في الدوام المرن مطلوبة", severity: "ERROR" });
    }
  }
  return issues;
}

export function validateScheduleAssignment(
  assignment: ScheduleAssignment,
  existing: ScheduleAssignment[],
): ScheduleIssue[] {
  const issues = validateSchedule(assignment.schedule);
  if (!isDateKey(assignment.effectiveFrom)) {
    issues.push({ code: "EFFECTIVE_FROM_INVALID", message: "تاريخ بداية السريان غير صالح", severity: "ERROR" });
  }
  if (assignment.effectiveTo && !isDateKey(assignment.effectiveTo)) {
    issues.push({ code: "EFFECTIVE_TO_INVALID", message: "تاريخ نهاية السريان غير صالح", severity: "ERROR" });
  }
  if (assignment.effectiveTo && assignment.effectiveTo < assignment.effectiveFrom) {
    issues.push({ code: "EFFECTIVE_RANGE_INVALID", message: "نهاية السريان قبل بدايته", severity: "ERROR" });
  }
  const from = assignment.effectiveFrom;
  const to = assignment.effectiveTo || "9999-12-31";
  for (const other of existing) {
    if (other.id === assignment.id) continue;
    if (other.employeeId !== assignment.employeeId) continue;
    const otherFrom = other.effectiveFrom;
    const otherTo = other.effectiveTo || "9999-12-31";
    if (from <= otherTo && otherFrom <= to) {
      issues.push({
        code: "SCHEDULE_OVERLAP",
        message: `يتعارض الإسناد مع الجدول الساري من ${otherFrom} إلى ${other.effectiveTo || "مفتوح"}`,
        severity: "ERROR",
      });
    }
  }
  return issues;
}

export function resolveScheduleAssignment(
  assignments: ScheduleAssignment[],
  date: string,
): { assignment: ScheduleAssignment | null; warning: string | null } {
  const candidates = assignments
    .filter(
      (assignment) =>
        assignment.effectiveFrom <= date &&
        (!assignment.effectiveTo || date <= assignment.effectiveTo),
    )
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1));
  if (!candidates.length) return { assignment: null, warning: null };
  return {
    assignment: candidates[0],
    warning:
      candidates.length > 1
        ? "توجد إسنادات جدول متعارضة؛ اعتُمد الأحدث سريانًا."
        : null,
  };
}

function rotationCycleDay(rotation: RotationRule, date: string): number {
  const cycle = rotation.onDays + rotation.offDays;
  if (cycle <= 0) return -1;
  const diff = daysBetween(rotation.anchorDate, date);
  const modulo = ((diff % cycle) + cycle) % cycle;
  return modulo;
}

function shiftId(assignment: ScheduleAssignment, date: string, index: number): string {
  return `${assignment.employeeId}:${assignment.id}:${date}:${index}`;
}

function segmentBounds(
  date: string,
  segment: { start: string; end?: string; durationMinutes?: number; dayOffset?: number },
  timezone: string,
): { start: Date; end: Date; warnings: string[] } {
  const warnings: string[] = [];
  const baseDate = addDays(date, Math.max(0, Math.floor(Number(segment.dayOffset || 0))));
  const resolvedStart = localDateTimeToInstant(baseDate, segment.start, timezone);
  if (resolvedStart.resolution === "nonexistent") warnings.push("NONEXISTENT_LOCAL_TIME");
  if (resolvedStart.resolution === "ambiguous") warnings.push("AMBIGUOUS_LOCAL_TIME");
  const start = resolvedStart.instant;
  const duration = Number(segment.durationMinutes);
  let end: Date;
  if (Number.isFinite(duration) && duration > 0) {
    end = new Date(start.getTime() + duration * 60_000);
  } else {
    const endTime = segment.end || segment.start;
    const endSameDay = localDateTimeToInstant(baseDate, endTime, timezone);
    end = endSameDay.instant.getTime() > start.getTime()
      ? endSameDay.instant
      : localDateTimeToInstant(addDays(baseDate, 1), endTime, timezone).instant;
    if (endSameDay.resolution === "nonexistent") warnings.push("NONEXISTENT_LOCAL_TIME");
    if (endSameDay.resolution === "ambiguous") warnings.push("AMBIGUOUS_LOCAL_TIME");
  }
  return { start, end, warnings };
}

function occurrenceFromSegment(
  assignment: ScheduleAssignment,
  date: string,
  index: number,
  timezone: string,
  segment: WorkSchedule["segments"][number],
): ShiftOccurrence {
  const bounds = segmentBounds(date, segment, timezone);
  const configuredBreak = positiveInteger(segment.breakMinutes, 0);
  const paidBreak = segment.paidBreak ? configuredBreak : 0;
  const unpaidBreak = segment.paidBreak ? 0 : configuredBreak;
  const durationMinutes = Math.max(0, Math.round((bounds.end.getTime() - bounds.start.getTime()) / 60_000));
  return {
    occurrenceId: shiftId(assignment, date, index),
    employeeId: assignment.employeeId,
    scheduleAssignmentId: assignment.id,
    occurrenceIndex: index,
    date,
    start: bounds.start,
    end: bounds.end,
    scheduledMinutes: Math.max(0, durationMinutes - unpaidBreak),
    paidBreakMinutes: paidBreak,
    unpaidBreakMinutes: unpaidBreak,
    timezone,
    schedule: assignment.schedule,
    workDay: true,
    warnings: bounds.warnings,
  };
}

/**
 * Expand effective assignments into concrete shift occurrences anchored
 * to [fromDate, toDate] (inclusive local dates). Overnight and day-offset
 * segments remain attached to their base attendance date even when their
 * actual start or end falls on another local date.
 */
export function expandScheduleOccurrences(
  assignments: ScheduleAssignment[],
  fromDate: string,
  toDate: string,
  defaultTimeZone: string,
  lookbackDays = 8,
): ShiftOccurrence[] {
  const occurrences: ShiftOccurrence[] = [];
  const maximumScheduleDayOffset = assignments.reduce(
    (maximum, assignment) =>
      Math.max(
        maximum,
        ...(assignment.schedule.segments || []).map((segment) => {
          const offset = Number(segment.dayOffset || 0);
          return Number.isFinite(offset)
            ? Math.min(31, Math.max(0, Math.floor(offset)))
            : 0;
        }),
      ),
    0,
  );
  const maximumShiftLookback = Math.ceil(MAX_SHIFT_MINUTES / (24 * 60));
  const effectiveLookbackDays = Math.max(
    lookbackDays,
    maximumScheduleDayOffset + maximumShiftLookback,
  );
  let cursor = addDays(fromDate, -effectiveLookbackDays);
  const last = toDate;
  let guard = 0;
  while (cursor <= last && guard < 4000) {
    const { assignment } = resolveScheduleAssignment(assignments, cursor);
    if (assignment) {
      const timezone = assignment.schedule.timezone || defaultTimeZone;
      const schedule = assignment.schedule;
      if (schedule.kind === "ROTATION" && schedule.rotation) {
        const cycleDay = rotationCycleDay(schedule.rotation, cursor);
        if (cycleDay >= 0 && cycleDay < schedule.rotation.onDays) {
          const segment = {
            start: schedule.rotation.startTime,
            durationMinutes: schedule.rotation.shiftDurationMinutes,
            breakMinutes: schedule.segments?.[0]?.breakMinutes || 0,
          };
          occurrences.push(occurrenceFromSegment(assignment, cursor, 0, timezone, segment));
        }
      } else if (schedule.workDays.length === 0 || schedule.workDays.includes(weekdayOf(cursor))) {
        schedule.segments.forEach((segment, index) => {
          occurrences.push(occurrenceFromSegment(assignment, cursor, index, timezone, segment));
        });
      }
    }
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return occurrences
    .filter(
      (occurrence) =>
        occurrence.date >= fromDate && occurrence.date <= toDate,
    )
    .sort((a, b) => a.start.getTime() - b.start.getTime() || a.occurrenceId.localeCompare(b.occurrenceId));
}

export function hasEffectiveSchedule(assignments: ScheduleAssignment[], date: string): boolean {
  return resolveScheduleAssignment(assignments, date).assignment !== null;
}
