/// Time evaluation mirrored from backend/src/enterprise/evaluation.ts.
library;

import 'package:timezone/timezone.dart' as tz;

import 'models.dart';
import 'time.dart';

/// Approved leave is represented as absolute UTC instants and clipped to each shift.
class ApprovedLeaveInterval {
  const ApprovedLeaveInterval({required this.startAt, required this.endAt});

  final DateTime startAt;
  final DateTime endAt;
}

class EvaluationContext {
  const EvaluationContext({
    required this.policy,
    required this.asOf,
    required this.location,
    this.holidayDates = const {},
    this.leaveDays = const {},
    this.approvedLeaveIntervals = const [],
    this.approvedEarlyCheckoutMinutes = 0,
    this.employeeStatus = 'active',
  });

  final AttendancePolicy policy;
  final DateTime asOf;
  final tz.Location location;
  final Set<String> holidayDates;
  final Set<String> leaveDays;
  final List<ApprovedLeaveInterval> approvedLeaveIntervals;
  final int approvedEarlyCheckoutMinutes;
  final String employeeStatus;
}

List<({int start, int end})> _mergeLeaveIntervals(
  int shiftStart,
  int shiftEnd,
  List<ApprovedLeaveInterval> intervals,
) {
  final clipped = intervals
      .map((interval) => (
            start: interval.startAt.toUtc().millisecondsSinceEpoch > shiftStart
                ? interval.startAt.toUtc().millisecondsSinceEpoch
                : shiftStart,
            end: interval.endAt.toUtc().millisecondsSinceEpoch < shiftEnd
                ? interval.endAt.toUtc().millisecondsSinceEpoch
                : shiftEnd,
          ))
      .where((interval) => interval.end > interval.start)
      .toList()
    ..sort((a, b) => a.start != b.start ? a.start.compareTo(b.start) : a.end.compareTo(b.end));

  final merged = <({int start, int end})>[];
  for (final interval in clipped) {
    if (merged.isNotEmpty && interval.start <= merged.last.end) {
      final previous = merged.removeLast();
      merged.add((start: previous.start, end: interval.end > previous.end ? interval.end : previous.end));
    } else {
      merged.add(interval);
    }
  }
  return merged;
}

bool _blocking(List<AttendanceException> exceptions) => exceptions.any((item) => item.severity == 'BLOCKING');

ShiftEvaluation evaluateShift(ShiftRecord shift, ShiftOccurrence occurrence, EvaluationContext context) {
  final policy = context.policy;
  final asOf = context.asOf;
  final location = context.location;
  final reasons = <String>[];
  final start = shift.scheduledStart;
  final end = shift.scheduledEnd;
  final leaveRanges = _mergeLeaveIntervals(
    start.millisecondsSinceEpoch,
    end.millisecondsSinceEpoch,
    context.approvedLeaveIntervals,
  );
  final leaveMinutes = leaveRanges.fold<int>(
    0,
    (total, range) => total + ((range.end - range.start) / minuteMs).round(),
  );
  final onLeave = context.leaveDays.contains(occurrence.date) ||
      leaveMinutes >= (occurrence.scheduledMinutes > 1 ? occurrence.scheduledMinutes : 1);
  final onHoliday = context.holidayDates.contains(occurrence.date);
  final flexible = occurrence.schedule.kind == 'FLEXIBLE';

  final exceptions = shift.exceptions.where((item) {
    if (onLeave || onHoliday) return item.code != 'MISSING_CHECK_IN' && item.code != 'ABSENT_NO_APPROVED_REASON';
    return true;
  }).toList();

  final minutes = EvaluationMinutes();
  minutes.scheduled = occurrence.scheduledMinutes;
  final expectedMinutes = minutes.scheduled - leaveMinutes;
  minutes.expected = onLeave ? 0 : (expectedMinutes < 0 ? 0 : expectedMinutes);
  minutes.actual = shift.status == 'COMPLETE' || shift.status == 'INVALID' ? shift.workedMinutes : 0;

  final actualStart = shift.actualStart;
  final actualEnd = shift.actualEnd;

  if (shift.status == 'OPEN' || shift.status == 'MISSING_CHECK_OUT' || shift.status == 'OVERDUE_OPEN_SHIFT') {
    if (actualStart != null) {
      final cap = end.millisecondsSinceEpoch + policy.maximumOvertimeMinutes * minuteMs;
      final projected = asOf.millisecondsSinceEpoch < cap ? asOf.millisecondsSinceEpoch : cap;
      final raw = (projected - actualStart.millisecondsSinceEpoch) ~/ minuteMs - shift.unpaidBreakMinutes;
      minutes.estimated = raw < 0 ? 0 : raw;
    }
    minutes.actual = 0;
    reasons.add('الساعات المعروضة لحالة المناوبة المفتوحة تقديرية وليست ساعات معتمدة.');
  } else {
    minutes.estimated = minutes.actual;
  }

  final startLeaveRanges = leaveRanges.where((range) => range.start <= start.millisecondsSinceEpoch && range.end > start.millisecondsSinceEpoch).toList();
  final expectedStart = startLeaveRanges.isEmpty
      ? start
      : DateTime.fromMillisecondsSinceEpoch(startLeaveRanges.first.end, isUtc: true);
  final endLeaveRanges = leaveRanges.where((range) => range.start < end.millisecondsSinceEpoch && range.end >= end.millisecondsSinceEpoch).toList();
  final expectedEnd = endLeaveRanges.isEmpty
      ? end
      : DateTime.fromMillisecondsSinceEpoch(endLeaveRanges.last.start, isUtc: true);
  if (actualStart != null && !flexible) {
    minutes.late = minutesBetween(expectedStart, actualStart) - (policy.graceMinutes < 0 ? 0 : policy.graceMinutes);
    if (minutes.late < 0) minutes.late = 0;
  }
  if (actualEnd != null) {
    final early = minutesBetween(actualEnd, expectedEnd) -
        (policy.earlyLeaveGraceMinutes < 0 ? 0 : policy.earlyLeaveGraceMinutes) -
        (context.approvedEarlyCheckoutMinutes < 0 ? 0 : context.approvedEarlyCheckoutMinutes);
    minutes.earlyLeave = early < 0 ? 0 : early;
    final overtime = minutesBetween(end, actualEnd) - (policy.overtimeGraceMinutes < 0 ? 0 : policy.overtimeGraceMinutes);
    final maximumOvertime = policy.maximumOvertimeMinutes < 0 ? 0 : policy.maximumOvertimeMinutes;
    final capped = overtime > maximumOvertime ? maximumOvertime : overtime;
    minutes.overtime = overtime >= (policy.minimumOvertimeMinutes < 0 ? 0 : policy.minimumOvertimeMinutes) && capped > 0 ? capped : 0;
    minutes.night = nightMinutes(actualStart!, actualEnd, location, policy.nightStart, policy.nightEnd);
    minutes.holiday = onHoliday ? holidayMinutes(actualStart, actualEnd, location, context.holidayDates) : 0;
  }

  String status;
  if (onLeave) {
    status = 'LEAVE';
  } else if (onHoliday && actualStart == null) {
    status = 'HOLIDAY';
  } else if (shift.status == 'NO_SHOW') {
    status = 'ABSENT';
  } else if (shift.status == 'SCHEDULED') {
    status = 'NOT_STARTED';
  } else if (shift.status == 'INVALID') {
    status = 'INVALID';
  } else if (shift.status == 'OPEN' || shift.status == 'MISSING_CHECK_OUT' || shift.status == 'OVERDUE_OPEN_SHIFT') {
    status = 'OPEN_SHIFT';
  } else if (minutes.late > 0) {
    status = 'LATE';
  } else {
    status = 'PRESENT';
  }

  if (context.employeeStatus != 'active') {
    exceptions.add(const AttendanceException(code: 'EMPLOYEE_NOT_ACTIVE', severity: 'BLOCKING', message: 'الموظف غير نشط في تاريخ المناوبة', eventIds: []));
    // Inactive employees must not accrue an unexcused absence.
    if (status == 'ABSENT' || status == 'NOT_STARTED') status = 'INVALID';
  }
  if (leaveMinutes > 0 && !onLeave) {
    reasons.add('إجازة جزئية معتمدة بواقع $leaveMinutes دقيقة، وتم تخفيض الوقت المتوقع وفق فترتها.');
  }
  if (minutes.late > 0) {
    exceptions.add(AttendanceException(code: 'LATE_ARRIVAL', severity: 'INFO', message: 'تأخر ${minutes.late} دقيقة عن بداية المناوبة', eventIds: shift.eventIds, minutes: minutes.late));
    reasons.add('تأخر ${minutes.late} دقيقة بعد احتساب السماح ${policy.graceMinutes} دقيقة.');
  }
  if (minutes.earlyLeave > 0) {
    exceptions.add(AttendanceException(code: 'EARLY_LEAVE', severity: 'INFO', message: 'انصراف مبكر ${minutes.earlyLeave} دقيقة', eventIds: shift.eventIds, minutes: minutes.earlyLeave));
    reasons.add('انصراف مبكر ${minutes.earlyLeave} دقيقة قبل نهاية المناوبة.');
  }
  if (minutes.overtime > 0) {
    exceptions.add(AttendanceException(code: 'OVERTIME', severity: 'INFO', message: 'عمل إضافي ${minutes.overtime} دقيقة', eventIds: shift.eventIds, minutes: minutes.overtime));
    reasons.add('عمل إضافي ${minutes.overtime} دقيقة بعد احتساب سماح ${policy.overtimeGraceMinutes} دقيقة.');
  }
  if (minutes.night > 0) {
    exceptions.add(AttendanceException(code: 'NIGHT_WORK', severity: 'INFO', message: 'عمل ليلي ${minutes.night} دقيقة', eventIds: shift.eventIds, minutes: minutes.night));
  }
  if (minutes.holiday > 0) {
    exceptions.add(AttendanceException(code: 'HOLIDAY_WORK', severity: 'INFO', message: 'عمل في عطلة رسمية ${minutes.holiday} دقيقة', eventIds: shift.eventIds, minutes: minutes.holiday));
  }
  if (status == 'ABSENT' && !onLeave) {
    exceptions.add(const AttendanceException(code: 'ABSENT_NO_APPROVED_REASON', severity: 'WARNING', message: 'غياب دون إجازة أو استئذان معتمد', eventIds: []));
  }

  final blocked = _blocking(exceptions) || status == 'ABSENT' || status == 'INVALID';
  final closed = shift.status != 'SCHEDULED' && shift.status != 'OPEN' && shift.status != 'MISSING_CHECK_OUT' && shift.status != 'OVERDUE_OPEN_SHIFT';
  minutes.approved = policy.autoApprove && !blocked && closed ? minutes.actual : 0;
  minutes.payable = roundMinutes(minutes.approved, policy.roundingMode, policy.roundingStepMinutes);
  if (policy.roundingMode == 'NEAREST' && policy.roundingStepMinutes > 1) {
    reasons.add('تم تقريب الساعات القابلة للدفع إلى أقرب ${policy.roundingStepMinutes} دقيقة وفق السياسة ${policy.version}.');
  }
  reasons.add('المناوبة المجدولة ${occurrence.date} من ${start.toUtc().toIso8601String()} إلى ${end.toUtc().toIso8601String()} (${occurrence.timezone}).');

  return ShiftEvaluation(
    shiftId: shift.shiftId,
    status: status,
    shiftStatus: shift.status,
    minutes: minutes,
    exceptions: exceptions,
    reasons: reasons,
    scheduledStart: start,
    scheduledEnd: end,
    actualStart: actualStart,
    actualEnd: actualEnd,
    employeeId: shift.employeeId,
    scheduleAssignmentId: shift.scheduleAssignmentId,
    timezone: occurrence.timezone,
  );
}
