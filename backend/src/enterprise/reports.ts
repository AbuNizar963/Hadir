/**
 * Reporting projections built only from raw events and evaluations.
 *
 * The daily activity report always uses the real occurrence day (calendar day),
 * never the shift attribution day, so an event is never dropped from its own
 * day just because its shift started on another day.
 */
import { dayKey, isDateKey, localTimeLabel } from "./time";
import type {
  DailyActivityRow,
  DayStatusRow,
  EffectiveTimeEvent,
  EvaluationMinutes,
  HoursReportRow,
  ShiftEvaluation,
  ShiftRecord,
} from "./types";
import { emptyEvaluationMinutes, addMinutes } from "./evaluation";

export type ShiftReportRow = {
  shiftId: string;
  employeeId: string;
  scheduledStart: string;
  scheduledEnd: string;
  actualStart: string | null;
  actualEnd: string | null;
  status: string;
  breakMinutes: number;
  paidBreakMinutes: number;
  unpaidBreakMinutes: number;
  workedMinutes: number;
  calendarDays: string[];
  spansDays: number;
  exceptions: string[];
};

export function buildDailyActivity(
  events: EffectiveTimeEvent[],
  day: string,
  timeZoneFor: (instant: string) => string,
): DailyActivityRow[] {
  if (!isDateKey(day)) return [];
  return events
    .filter((event) => dayKey(event.effectiveOccurredAt, timeZoneFor(event.effectiveOccurredAt)) === day)
    .map((event) => {
      const timezone = timeZoneFor(event.effectiveOccurredAt);
      return {
        eventId: event.eventId,
        employeeId: event.employeeId,
        type: event.effectiveType,
        occurredAt: event.effectiveOccurredAt,
        localTime: localTimeLabel(event.effectiveOccurredAt, timezone),
        timezone,
        source: event.source,
        deviceId: event.provenance.deviceId || null,
        // An assignment id is not a paired shift id. Keep the latter null
        // until an actual pairing result is supplied to this projection.
        shiftId: null,
        scheduleAssignmentId: event.scheduleAssignmentId || null,
        voided: event.voided,
        amended: event.amended,
      };
    })
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.eventId.localeCompare(b.eventId));
}

export function buildShiftReport(shifts: ShiftRecord[]): ShiftReportRow[] {
  return shifts
    .map((shift) => ({
      shiftId: shift.shiftId,
      employeeId: shift.employeeId,
      scheduledStart: shift.scheduledStart,
      scheduledEnd: shift.scheduledEnd,
      actualStart: shift.actualStart,
      actualEnd: shift.actualEnd,
      status: shift.status,
      breakMinutes: shift.breakMinutes,
      paidBreakMinutes: shift.paidBreakMinutes,
      unpaidBreakMinutes: shift.unpaidBreakMinutes,
      workedMinutes: shift.workedMinutes,
      calendarDays: shift.calendarDays,
      spansDays: shift.calendarDays.length,
      exceptions: shift.exceptions.map((item) => item.code),
    }))
    .sort((a, b) => a.scheduledStart.localeCompare(b.scheduledStart));
}

export function buildHoursReport(
  evaluations: Array<{ attendanceDay: string; evaluation: ShiftEvaluation }>,
): HoursReportRow[] {
  const rows = new Map<string, HoursReportRow>();
  for (const { attendanceDay, evaluation } of evaluations) {
    const key = `${evaluation.employeeId}:${attendanceDay}`;
    const row =
      rows.get(key) ||
      ({
        employeeId: evaluation.employeeId,
        attendanceDay,
        shifts: 0,
        minutes: emptyEvaluationMinutes(),
      } satisfies HoursReportRow);
    row.shifts += 1;
    addMinutes(row.minutes, evaluation.minutes);
    rows.set(key, row);
  }
  return [...rows.values()].sort(
    (a, b) => a.attendanceDay.localeCompare(b.attendanceDay) || a.employeeId.localeCompare(b.employeeId),
  );
}

export function summariseDayStatus(rows: DayStatusRow[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.status] = (counts[row.status] || 0) + 1;
  return counts;
}

export function totalMinutes(rows: DayStatusRow[]): EvaluationMinutes {
  const total = emptyEvaluationMinutes();
  for (const row of rows) addMinutes(total, row.minutes);
  return total;
}
