/// Deterministic pairing mirrored from backend/src/enterprise/pairing.ts.
library;

import 'package:timezone/timezone.dart' as tz;

import 'models.dart';
import 'time.dart';

class PairingResult {
  PairingResult(this.shifts, this.unassigned, this.exceptions);
  final List<ShiftRecord> shifts;
  final List<RawTimeEvent> unassigned;
  final List<AttendanceException> exceptions;
}

class _Window {
  const _Window(this.from, this.to);
  final int from;
  final int to;
}

_Window _assignmentWindow(ShiftOccurrence occurrence, AttendancePolicy policy) {
  final early = (occurrence.schedule.earlyCheckInWindowMinutes < 0 ? 0 : occurrence.schedule.earlyCheckInWindowMinutes) * minuteMs;
  final late = (occurrence.schedule.lateCheckOutWindowMinutes < 0 ? 0 : occurrence.schedule.lateCheckOutWindowMinutes) * minuteMs;
  return _Window(occurrence.start.millisecondsSinceEpoch - early, occurrence.end.millisecondsSinceEpoch + late);
}

ShiftOccurrence? assignEventToOccurrence(RawTimeEvent event, List<ShiftOccurrence> occurrences, AttendancePolicy policy) {
  final at = event.effectiveAt.millisecondsSinceEpoch;
  final candidates = occurrences.where((occurrence) {
    final window = _assignmentWindow(occurrence, policy);
    return at >= window.from && at <= window.to;
  }).toList();
  if (candidates.isEmpty) return null;
  final containing = candidates.where((occurrence) => at >= occurrence.start.millisecondsSinceEpoch && at < occurrence.end.millisecondsSinceEpoch).toList();
  final pool = containing.isNotEmpty ? containing : candidates;
  pool.sort((a, b) {
    final distanceA = _min((at - a.start.millisecondsSinceEpoch).abs(), (at - a.end.millisecondsSinceEpoch).abs());
    final distanceB = _min((at - b.start.millisecondsSinceEpoch).abs(), (at - b.end.millisecondsSinceEpoch).abs());
    return distanceA != distanceB ? distanceA.compareTo(distanceB) : b.start.compareTo(a.start);
  });
  return pool.first;
}

int _min(int a, int b) => a < b ? a : b;

class _MutableShift {
  _MutableShift(this.occurrence, this.index);
  final ShiftOccurrence occurrence;
  final int index;
  RawTimeEvent? checkIn;
  RawTimeEvent? checkOut;
  RawTimeEvent? breakStart;
  int breakMinutes = 0;
  final List<String> eventIds = [];
  final List<AttendanceException> exceptions = [];
  bool invalidOrder = false;
}

AttendanceException _exception(String code, String severity, String message, List<String> eventIds, [int? minutes]) =>
    AttendanceException(code: code, severity: severity, message: message, eventIds: eventIds, minutes: minutes);

ShiftRecord _finalise(_MutableShift shift, DateTime asOf, AttendancePolicy policy, tz.Location location) {
  final occurrence = shift.occurrence;
  final exceptions = [...shift.exceptions];
  final scheduledEnd = occurrence.end.millisecondsSinceEpoch;
  final policyMaxShiftMs = (policy.maxShiftMinutes < 60 ? 60 : policy.maxShiftMinutes) * minuteMs;
  final scheduledDurationMs = scheduledEnd - occurrence.start.millisecondsSinceEpoch;
  // A deliberately scheduled long rotation must not become overdue before its
  // scheduled end. For shifts longer than the policy limit, the policy limit
  // becomes the allowed overrun after the scheduled end.
  final maxShiftEnd = scheduledDurationMs > policyMaxShiftMs
      ? scheduledEnd + policyMaxShiftMs
      : occurrence.start.millisecondsSinceEpoch + policyMaxShiftMs;
  final isOpen = shift.checkIn != null && shift.checkOut == null;
  String status;
  if (shift.checkIn == null) {
    final absenceDelay = policy.absenceAfterMinutes < 0
        ? 0
        : policy.absenceAfterMinutes;
    final absenceAt =
        occurrence.start.millisecondsSinceEpoch + absenceDelay * minuteMs;
    status = asOf.millisecondsSinceEpoch >= absenceAt ? 'NO_SHOW' : 'SCHEDULED';
    if (status == 'NO_SHOW') {
      exceptions.add(_exception('MISSING_CHECK_IN', 'WARNING', 'لا يوجد تسجيل حضور لهذه المناوبة', const []));
    }
  } else if (shift.invalidOrder) {
    status = 'INVALID';
  } else if (isOpen) {
    final overdueAt = maxShiftEnd < scheduledEnd + dayMs ? maxShiftEnd : scheduledEnd + dayMs;
    if (asOf.millisecondsSinceEpoch >= maxShiftEnd) {
      status = 'OVERDUE_OPEN_SHIFT';
      exceptions.add(_exception('OVERDUE_OPEN_SHIFT', 'BLOCKING', 'مناوبة مفتوحة تجاوزت المدة القصوى دون تسجيل خروج', shift.eventIds));
    } else if (asOf.millisecondsSinceEpoch >= overdueAt) {
      status = 'MISSING_CHECK_OUT';
      exceptions.add(_exception('MISSING_CHECK_OUT', 'WARNING', 'لم يُسجَّل انصراف؛ المناوبة ما زالت مفتوحة', shift.eventIds));
    } else {
      status = 'OPEN';
      exceptions.add(_exception('OPEN_SHIFT', 'INFO', 'المناوبة مفتوحة قيد التنفيذ', shift.eventIds));
    }
  } else {
    status = 'COMPLETE';
  }

  final start = shift.checkIn?.effectiveAt;
  final end = shift.checkOut?.effectiveAt;
  final paidBreakMinutes = shift.breakMinutes < occurrence.paidBreakMinutes
      ? shift.breakMinutes
      : occurrence.paidBreakMinutes;
  final unpaidBreakMinutes = shift.breakMinutes - paidBreakMinutes;
  var workedMinutes = 0;
  if (start != null && end != null && !end.isBefore(start)) {
    final elapsedMinutes =
        (end.difference(start).inMilliseconds / minuteMs).round();
    final raw = elapsedMinutes - unpaidBreakMinutes;
    workedMinutes = raw < 0 ? 0 : raw;
  }

  final calendarDays = <String>{};
  if (start != null && end != null) {
    var cursor = start.millisecondsSinceEpoch;
    while (cursor <= end.millisecondsSinceEpoch) {
      calendarDays.add(dayKey(DateTime.fromMillisecondsSinceEpoch(cursor, isUtc: true), location));
      cursor += 6 * 60 * minuteMs;
    }
    calendarDays.add(dayKey(end, location));
  } else if (start != null) {
    calendarDays.add(dayKey(start, location));
  }

  final sortedDays = calendarDays.toList()..sort();
  return ShiftRecord(
    shiftId: shift.index == 0 ? occurrence.occurrenceId : '${occurrence.occurrenceId}#${shift.index}',
    employeeId: occurrence.employeeId,
    scheduleAssignmentId: occurrence.scheduleAssignmentId,
    occurrenceIndex: occurrence.occurrenceIndex,
    scheduledStart: occurrence.start,
    scheduledEnd: occurrence.end,
    actualStart: start,
    actualEnd: end,
    status: status,
    breakMinutes: shift.breakMinutes,
    paidBreakMinutes: paidBreakMinutes,
    unpaidBreakMinutes: unpaidBreakMinutes,
    workedMinutes: workedMinutes,
    eventIds: shift.eventIds.toSet().toList(),
    exceptions: exceptions,
    calendarDays: sortedDays,
  );
}

PairingResult pairEvents(List<ShiftOccurrence> occurrences, List<RawTimeEvent> events, DateTime asOf, AttendancePolicy policy) {
  final sorted = [...events]..sort((a, b) {
      final byTime = a.effectiveAt.compareTo(b.effectiveAt);
      if (byTime != 0) return byTime;
      if (a.sequence != b.sequence) return a.sequence.compareTo(b.sequence);
      return a.eventId.compareTo(b.eventId);
    });

  final byOccurrence = <String, List<RawTimeEvent>>{};
  final unassigned = <RawTimeEvent>[];
  final openCheckInByOccurrence = <String, int>{};

  for (final event in sorted) {
    var occurrence = assignEventToOccurrence(event, occurrences, policy);
    if (event.effectiveKind == EventType.checkOut) {
      final at = event.effectiveAt.millisecondsSinceEpoch;
      final withOpen = occurrences.where((item) {
        final window = _assignmentWindow(item, policy);
        return openCheckInByOccurrence.containsKey(item.occurrenceId) && at >= window.from && at <= window.to;
      }).toList()
        ..sort((a, b) => (openCheckInByOccurrence[b.occurrenceId] ?? 0).compareTo(openCheckInByOccurrence[a.occurrenceId] ?? 0));
      if (withOpen.isNotEmpty) occurrence = withOpen.first;
    }
    if (occurrence == null) {
      unassigned.add(event);
      continue;
    }
    if (event.effectiveKind == EventType.checkIn) {
      openCheckInByOccurrence[occurrence.occurrenceId] = event.effectiveAt.millisecondsSinceEpoch;
    } else if (event.effectiveKind == EventType.checkOut) {
      openCheckInByOccurrence.remove(occurrence.occurrenceId);
    }
    (byOccurrence[occurrence.occurrenceId] ??= []).add(event);
  }

  final shifts = <ShiftRecord>[];
  for (final occurrence in occurrences) {
    final occurrenceEvents = byOccurrence[occurrence.occurrenceId] ?? const <RawTimeEvent>[];
    final mutable = <_MutableShift>[_MutableShift(occurrence, 0)];
    final open = <_MutableShift>[];
    final location = tz.getLocation(occurrence.timezone);

    for (final event in occurrenceEvents) {
      final current = open.isEmpty ? null : open.last;
      if (event.effectiveKind == EventType.checkIn) {
        if (current != null) {
          current.exceptions.add(_exception('DUPLICATE_CHECK_IN', 'WARNING', 'تسجيل دخول مكرر قبل تسجيل الخروج؛ تم اعتماد أول تسجيل', [...current.eventIds, event.eventId]));
          current.eventIds.add(event.eventId);
          continue;
        }
        final shift = _MutableShift(occurrence, mutable.where((item) => item.checkIn != null).length);
        shift.checkIn = event;
        shift.eventIds.add(event.eventId);
        mutable.add(shift);
        open.add(shift);
      } else if (event.effectiveKind == EventType.checkOut) {
        if (current == null) {
          mutable.first.exceptions.add(_exception('CHECK_OUT_WITHOUT_CHECK_IN', 'WARNING', 'تسجيل خروج دون تسجيل دخول سابق', [event.eventId]));
          mutable.first.eventIds.add(event.eventId);
          continue;
        }
        if (current.breakStart != null) {
          current.exceptions.add(_exception(
            'OPEN_BREAK_AT_CHECKOUT',
            'BLOCKING',
            'تم تسجيل الانصراف قبل إغلاق الاستراحة',
            [current.breakStart!.eventId, event.eventId],
          ));
          current.breakStart = null;
        }
        current.checkOut = event;
        current.eventIds.add(event.eventId);
        if (!event.effectiveAt.isAfter(current.checkIn!.effectiveAt)) {
          current.invalidOrder = true;
          current.exceptions.add(_exception('INVALID_EVENT_ORDER', 'BLOCKING', 'وقت الخروج قبل وقت الدخول', current.eventIds));
        }
        open.removeLast();
      } else if (event.effectiveKind == EventType.breakStart) {
        if (current == null) {
          mutable.first.exceptions.add(_exception('UNMATCHED_BREAK_START', 'INFO', 'بداية استراحة دون مناوبة مفتوحة', [event.eventId]));
          continue;
        }
        if (current.breakStart != null) {
          current.exceptions.add(_exception(
            'DUPLICATE_BREAK_START',
            'BLOCKING',
            'بداية استراحة جديدة قبل إغلاق الاستراحة السابقة',
            [current.breakStart!.eventId, event.eventId],
          ));
          current.eventIds.add(event.eventId);
          continue;
        }
        current.breakStart = event;
        current.eventIds.add(event.eventId);
      } else if (event.effectiveKind == EventType.breakEnd) {
        if (current == null || current.breakStart == null) {
          mutable.first.exceptions.add(_exception('UNMATCHED_BREAK_END', 'INFO', 'نهاية استراحة دون بداية مطابقة', [event.eventId]));
          continue;
        }
        final minutes = minutesBetween(current.breakStart!.effectiveAt, event.effectiveAt);
        current.breakMinutes += minutes < 0 ? 0 : minutes;
        current.eventIds.add(event.eventId);
        current.breakStart = null;
      }
    }

    final withCheckIn = mutable.where((item) => item.checkIn != null).toList();
    if (withCheckIn.isEmpty) {
      shifts.add(_finalise(mutable.first, asOf, policy, location));
    } else {
      for (final shift in withCheckIn) {
        shifts.add(_finalise(shift, asOf, policy, location));
      }
    }
  }

  final exceptions = unassigned.map((event) => _exception('EVENT_OUTSIDE_SCHEDULE', 'WARNING', 'حدث خارج أي مناوبة مجدولة', [event.eventId])).toList();
  return PairingResult(shifts, unassigned, exceptions);
}
