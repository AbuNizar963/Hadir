/// Effective-dated schedules mirrored from backend/src/enterprise/schedules.ts.
library;

import 'package:timezone/timezone.dart' as tz;

import 'models.dart';
import 'time.dart';

class ScheduleResolution {
  const ScheduleResolution(this.assignment, this.warning);
  final ScheduleAssignment? assignment;
  final String? warning;
}

ScheduleResolution resolveScheduleAssignment(List<ScheduleAssignment> assignments, String date) {
  final candidates = assignments
      .where((assignment) => assignment.effectiveFrom.compareTo(date) <= 0 && (assignment.effectiveTo == null || date.compareTo(assignment.effectiveTo!) <= 0))
      .toList()
    ..sort((a, b) => b.effectiveFrom.compareTo(a.effectiveFrom));
  if (candidates.isEmpty) return const ScheduleResolution(null, null);
  return ScheduleResolution(candidates.first, candidates.length > 1 ? 'توجد إسنادات جدول متعارضة؛ اعتُمد الأحدث سريانًا.' : null);
}

int _rotationCycleDay(RotationRule rotation, String date) {
  final cycle = rotation.onDays + rotation.offDays;
  if (cycle <= 0) return -1;
  final diff = daysBetween(rotation.anchorDate, date);
  return ((diff % cycle) + cycle) % cycle;
}

ShiftOccurrence _occurrence(ShiftOccurrence Function(DateTime start, DateTime end, List<String> warnings, int durationMinutes, int paidBreak, int unpaidBreak) build, ScheduleAssignment assignment, String date, int index, tz.Location location, ShiftSegment segment) {
  final warnings = <String>[];
  final baseDate = addDays(date, segment.dayOffset < 0 ? 0 : segment.dayOffset);
  final startResolution = localDateTimeToInstant(baseDate, segment.start, location);
  if (startResolution.resolution == 'nonexistent') warnings.add('NONEXISTENT_LOCAL_TIME');
  if (startResolution.resolution == 'ambiguous') warnings.add('AMBIGUOUS_LOCAL_TIME');
  final start = startResolution.instant;
  DateTime end;
  final duration = segment.durationMinutes;
  if (duration != null && duration > 0) {
    end = start.add(Duration(minutes: duration));
  } else {
    final endTime = segment.end ?? segment.start;
    final sameDay = localDateTimeToInstant(baseDate, endTime, location);
    end = sameDay.instant.isAfter(start) ? sameDay.instant : localDateTimeToInstant(addDays(baseDate, 1), endTime, location).instant;
    if (sameDay.resolution == 'nonexistent') warnings.add('NONEXISTENT_LOCAL_TIME');
    if (sameDay.resolution == 'ambiguous') warnings.add('AMBIGUOUS_LOCAL_TIME');
  }
  final durationMinutes = end.difference(start).inMinutes;
  final paidBreak = segment.paidBreak ? segment.breakMinutes : 0;
  final unpaidBreak = segment.paidBreak ? 0 : segment.breakMinutes;
  return build(start, end, warnings.toSet().toList()..sort(), durationMinutes, paidBreak, unpaidBreak);
}

List<ShiftOccurrence> expandScheduleOccurrences(List<ScheduleAssignment> assignments, String fromDate, String toDate, tz.Location defaultLocation, {int lookbackDays = 8}) {
  final occurrences = <ShiftOccurrence>[];
  var cursor = addDays(fromDate, -lookbackDays);
  var guard = 0;
  while (cursor.compareTo(toDate) <= 0 && guard < 4000) {
    final assignment = resolveScheduleAssignment(assignments, cursor).assignment;
    if (assignment != null) {
      final location = tz.getLocation(assignment.schedule.timezone ?? defaultLocation.name);
      final schedule = assignment.schedule;
      if (schedule.kind == 'ROTATION' && schedule.rotation != null) {
        final cycleDay = _rotationCycleDay(schedule.rotation!, cursor);
        if (cycleDay >= 0 && cycleDay < schedule.rotation!.onDays) {
          final segment = ShiftSegment(
            start: schedule.rotation!.startTime,
            durationMinutes: schedule.rotation!.shiftDurationMinutes,
            breakMinutes: schedule.segments.isNotEmpty ? schedule.segments.first.breakMinutes : 0,
          );
          occurrences.add(_occurrence(
            (start, end, warnings, durationMinutes, paidBreak, unpaidBreak) => ShiftOccurrence(
              occurrenceId: '${assignment.employeeId}:${assignment.id}:$cursor:0',
              employeeId: assignment.employeeId,
              scheduleAssignmentId: assignment.id,
              occurrenceIndex: 0,
              date: cursor,
              start: start,
              end: end,
              scheduledMinutes: durationMinutes - unpaidBreak < 0 ? 0 : durationMinutes - unpaidBreak,
              paidBreakMinutes: paidBreak,
              unpaidBreakMinutes: unpaidBreak,
              timezone: location.name,
              schedule: schedule,
              warnings: warnings,
            ),
            assignment,
            cursor,
            0,
            location,
            segment,
          ));
        }
      } else if (schedule.workDays.isEmpty || schedule.workDays.contains(weekdayOf(cursor))) {
        for (var index = 0; index < schedule.segments.length; index += 1) {
          final segment = schedule.segments[index];
          occurrences.add(_occurrence(
            (start, end, warnings, durationMinutes, paidBreak, unpaidBreak) => ShiftOccurrence(
              occurrenceId: '${assignment.employeeId}:${assignment.id}:$cursor:$index',
              employeeId: assignment.employeeId,
              scheduleAssignmentId: assignment.id,
              occurrenceIndex: index,
              date: cursor,
              start: start,
              end: end,
              scheduledMinutes: durationMinutes - unpaidBreak < 0 ? 0 : durationMinutes - unpaidBreak,
              paidBreakMinutes: paidBreak,
              unpaidBreakMinutes: unpaidBreak,
              timezone: location.name,
              schedule: schedule,
              warnings: warnings,
            ),
            assignment,
            cursor,
            index,
            location,
            segment,
          ));
        }
      }
    }
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  final fromInstant = localDateTimeToInstant(fromDate, '00:00', defaultLocation).instant.millisecondsSinceEpoch;
  final toInstant = localDateTimeToInstant(addDays(toDate, 1), '00:00', defaultLocation).instant.millisecondsSinceEpoch;
  occurrences.removeWhere((occurrence) => !(occurrence.end.millisecondsSinceEpoch > fromInstant && occurrence.start.millisecondsSinceEpoch < toInstant));
  occurrences.sort((a, b) {
    final byStart = a.start.compareTo(b.start);
    return byStart != 0 ? byStart : a.occurrenceId.compareTo(b.occurrenceId);
  });
  return occurrences;
}
