import 'dart:convert';
import 'dart:io';

import 'package:collection/collection.dart';
import 'package:test/test.dart';
import 'package:timezone/data/latest.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;

// ignore: depend_on_referenced_packages
import 'package:hadir/core/attendance_engine/evaluation.dart';

// The verifier lives under tool/ but exercises the application package.
// ignore: depend_on_referenced_packages
import 'package:hadir/core/attendance_engine/engine.dart';
// ignore: depend_on_referenced_packages
import 'package:hadir/core/attendance_engine/time.dart';
// ignore: depend_on_referenced_packages
import 'package:hadir/core/attendance_engine/models.dart';
// ignore: depend_on_referenced_packages
import 'package:hadir/core/attendance_engine/schedules.dart';
// ignore: depend_on_referenced_packages
import 'package:hadir/core/attendance_engine/pairing.dart';

void main() {
  tzdata.initializeTimeZones();

  final scenarios = jsonDecode(File('../../contracts/attendance/v1/scenarios.json').readAsStringSync()) as Map<String, dynamic>;
  final expected = jsonDecode(File('../../contracts/attendance/v1/expected.json').readAsStringSync()) as Map<String, dynamic>;
  final policy = policyFromJson(scenarios['policy'] as Map<String, dynamic>);

  test('contract metadata matches the TypeScript engine', () {
    expect(scenarios['contractVersion'], 'hadir.attendance.v1');
    expect(scenarios['engineVersion'], 'enterprise-attendance-1.0.1');
    expect(expected['contractVersion'], scenarios['contractVersion']);
  });

  for (final scenario in scenarios['scenarios'] as List) {
    final map = scenario as Map<String, dynamic>;
    final name = map['name'] as String;
    test('parity: $name', () {
      final run = runScenario(map, policy);
      expect(
        const DeepCollectionEquality().equals(run.toJson(), expected['scenarios'][name]),
        isTrue,
        reason: 'Dart and TypeScript engines disagree for $name\nDart: ${jsonEncode(run.toJson())}',
      );
    });
  }

  final nightWork = (scenarios['scenarios'] as List)
      .cast<Map<String, dynamic>>()
      .firstWhere((item) => item['name'] == 'night_work');

  test('overnight work counts minutes on the following holiday', () {
    final scenario = Map<String, dynamic>.from(nightWork)
      ..['holidayDates'] = ['2026-03-03'];
    final run = runScenario(scenario, policy);
    expect(run.evaluations.single.minutes.holiday, 360);
    expect(run.evaluations.single.exceptions.map((item) => item.code), contains('HOLIDAY_WORK'));
  });

  test('pairing is deterministic when events arrive out of chronological order', () {
    final sameDay = (scenarios['scenarios'] as List)
        .cast<Map<String, dynamic>>()
        .firstWhere((item) => item['name'] == 'same_day');
    final reordered = Map<String, dynamic>.from(sameDay)
      ..['events'] = (sameDay['events'] as List).reversed.toList();
    final expectedRun = runScenario(sameDay, policy).toJson();
    final reorderedRun = runScenario(reordered, policy).toJson();
    expect(
      const DeepCollectionEquality().equals(reorderedRun, expectedRun),
      isTrue,
    );
  });

  test('rotation schedules and pairing preserve 24 to 168 hour shifts', () {
    for (final durationHours in [24, 36, 48, 72, 96, 168]) {
      final durationMinutes = durationHours * 60;
      final assignment = ScheduleAssignment(
        id: 'rotation-$durationHours',
        employeeId: 'employee-long-shift',
        effectiveFrom: '2026-03-01',
        effectiveTo: null,
        policyVersion: 'policy-test',
        schedule: WorkSchedule(
          kind: 'ROTATION',
          timezone: 'Asia/Damascus',
          workDays: const [],
          segments: const [ShiftSegment(start: '08:00')],
          rotation: RotationRule(
            anchorDate: '2026-03-01',
            onDays: 1,
            offDays: 5,
            startTime: '08:00',
            shiftDurationMinutes: durationMinutes,
          ),
        ),
      );
      final occurrence = expandScheduleOccurrences(
        [assignment],
        '2026-03-01',
        '2026-03-01',
        tz.getLocation('Asia/Damascus'),
      ).single;
      expect(occurrence.scheduledMinutes, durationMinutes);
      expect(occurrence.end.difference(occurrence.start).inMinutes, durationMinutes);

      RawTimeEvent event(String id, EventType type, DateTime at, int sequence) => RawTimeEvent(
            eventId: id,
            employeeId: assignment.employeeId,
            type: type,
            occurredAt: at,
            serverReceivedAt: at,
            timezone: 'Asia/Damascus',
            source: 'DEVICE',
            idempotencyKey: id,
            sequence: sequence,
            scheduleAssignmentId: assignment.id,
          );
      final paired = pairEvents(
        [occurrence],
        [
          event('long-$durationHours-in', EventType.checkIn, occurrence.start, 1),
          event('long-$durationHours-out', EventType.checkOut, occurrence.end, 2),
        ],
        occurrence.end.add(const Duration(minutes: 1)),
        policy,
      );
      expect(paired.shifts, hasLength(1));
      expect(paired.shifts.single.status, 'COMPLETE');
      expect(paired.shifts.single.workedMinutes, durationMinutes);

      if (durationHours >= 96) {
        final openCheckIn = event('open-$durationHours-in', EventType.checkIn, occurrence.start, 1);
        String openStatus(DateTime asOf) =>
            pairEvents([occurrence], [openCheckIn], asOf, policy).shifts.single.status;

        expect(openStatus(occurrence.end.subtract(const Duration(minutes: 1))), 'OPEN');
        expect(openStatus(occurrence.end.add(const Duration(minutes: 1))), 'OPEN');
        expect(openStatus(occurrence.end.add(const Duration(hours: 24)).subtract(const Duration(minutes: 1))), 'OPEN');
        expect(openStatus(occurrence.end.add(const Duration(hours: 24))), 'MISSING_CHECK_OUT');
        expect(openStatus(occurrence.end.add(const Duration(hours: 72)).subtract(const Duration(minutes: 1))), 'MISSING_CHECK_OUT');
        expect(openStatus(occurrence.end.add(const Duration(hours: 72))), 'OVERDUE_OPEN_SHIFT');
      }
    }
  });


  test('duration and overlap helpers round fractional minutes like TypeScript', () {
    final start = DateTime.utc(2026, 3, 1, 8);
    final end = start.add(const Duration(seconds: 59));
    expect(minutesBetween(start, end), 1);
    expect(overlapMinutes(start, end, start, end), 1);
    expect(minutesBetween(start, start.add(const Duration(seconds: 29))), 0);
  });

  test('worked minutes round fractional minutes consistently with TypeScript', () {
    final assignment = ScheduleAssignment(
      id: 'rounding-59-seconds',
      employeeId: 'employee-rounding',
      effectiveFrom: '2026-03-01',
      effectiveTo: null,
      policyVersion: 'policy-test',
      schedule: WorkSchedule(
        kind: 'FIXED',
        timezone: 'Asia/Damascus',
        workDays: const [],
        segments: const [ShiftSegment(start: '08:00', durationMinutes: 480)],
      ),
    );
    final occurrence = expandScheduleOccurrences(
      [assignment],
      '2026-03-01',
      '2026-03-01',
      tz.getLocation('Asia/Damascus'),
    ).single;
    RawTimeEvent event(String id, EventType type, DateTime at, int sequence) =>
        RawTimeEvent(
          eventId: id,
          employeeId: assignment.employeeId,
          type: type,
          occurredAt: at,
          serverReceivedAt: at,
          timezone: 'Asia/Damascus',
          source: 'DEVICE',
          idempotencyKey: id,
          sequence: sequence,
          scheduleAssignmentId: assignment.id,
        );
    final paired = pairEvents(
      [occurrence],
      [
        event('rounding-in', EventType.checkIn, occurrence.start, 1),
        event(
          'rounding-out',
          EventType.checkOut,
          occurrence.start.add(const Duration(seconds: 59)),
          2,
        ),
      ],
      occurrence.start.add(const Duration(minutes: 1)),
      policy,
    );
    expect(paired.shifts.single.workedMinutes, 1);
  });

  test('negative absence delay is clamped to the scheduled start like TypeScript', () {
    final assignment = ScheduleAssignment(
      id: 'negative-absence-delay',
      employeeId: 'employee-absence',
      effectiveFrom: '2026-03-01',
      effectiveTo: null,
      policyVersion: 'policy-test',
      schedule: WorkSchedule(
        kind: 'FIXED',
        timezone: 'Asia/Damascus',
        workDays: const [],
        segments: const [ShiftSegment(start: '08:00', durationMinutes: 480)],
      ),
    );
    final occurrence = expandScheduleOccurrences(
      [assignment],
      '2026-03-01',
      '2026-03-01',
      tz.getLocation('Asia/Damascus'),
    ).single;
    final negativePolicy = policyFromJson(
      Map<String, dynamic>.from(scenarios['policy'] as Map)
        ..['absenceAfterMinutes'] = -60,
    );
    expect(
      pairEvents(
        [occurrence],
        const [],
        occurrence.start.subtract(const Duration(minutes: 1)),
        negativePolicy,
      ).shifts.single.status,
      'SCHEDULED',
    );
    expect(
      pairEvents(
        [occurrence],
        const [],
        occurrence.start,
        negativePolicy,
      ).shifts.single.status,
      'NO_SHOW',
    );
  });

  test('paid and unpaid breaks affect worked minutes according to schedule policy', () {
    final paidScenario = (scenarios['scenarios'] as List)
        .cast<Map<String, dynamic>>()
        .firstWhere((item) => item['name'] == 'paid_break');
    final paid = runScenario(paidScenario, policy);
    expect(paid.shifts.single.breakMinutes, 30);
    expect(paid.shifts.single.paidBreakMinutes, 30);
    expect(paid.shifts.single.unpaidBreakMinutes, 0);
    expect(paid.shifts.single.workedMinutes, 480);

    final unpaidScenario = (scenarios['scenarios'] as List)
        .cast<Map<String, dynamic>>()
        .firstWhere((item) => item['name'] == 'unpaid_break');
    final unpaid = runScenario(unpaidScenario, policy);
    expect(unpaid.shifts.single.breakMinutes, 30);
    expect(unpaid.shifts.single.paidBreakMinutes, 0);
    expect(unpaid.shifts.single.unpaidBreakMinutes, 30);
    expect(unpaid.shifts.single.workedMinutes, 450);
  });

  test('overnight shift reports night minutes across the calendar boundary', () {
    final scenario = (scenarios['scenarios'] as List)
        .cast<Map<String, dynamic>>()
        .firstWhere((item) => item['name'] == 'night_work');
    final run = runScenario(scenario, policy);
    expect(run.evaluations.single.minutes.night, 480);
    expect(run.shifts.single.calendarDays, ['2026-03-02', '2026-03-03']);
  });

  test('approved partial leave reduces expected minutes and adjusts late boundary', () {
    final scenario = (scenarios['scenarios'] as List)
        .cast<Map<String, dynamic>>()
        .firstWhere((item) => item['name'] == 'same_day');
    final run = runScenario(scenario, policy);
    final evaluation = evaluateShift(
      run.shifts.first,
      run.occurrences.first,
      EvaluationContext(
        policy: policy,
        asOf: DateTime.parse(scenario['asOf'] as String),
        location: tz.getLocation(scenario['timezone'] as String),
        approvedLeaveIntervals: [
          ApprovedLeaveInterval(
            startAt: DateTime.utc(2026, 3, 2, 6),
            endAt: DateTime.utc(2026, 3, 2, 7),
          ),
        ],
      ),
    );
    expect(evaluation.minutes.expected, 420);
    expect(evaluation.minutes.late, 0);
  });

  test('suspended employees are not classified as unexcused absences', () {
    final base = (scenarios['scenarios'] as List)
        .cast<Map<String, dynamic>>()
        .firstWhere((item) => item['name'] == 'same_day');
    final scenario = Map<String, dynamic>.from(base)..['events'] = <Map<String, dynamic>>[];
    final run = runScenario(scenario, policy);
    final evaluation = evaluateShift(
      run.shifts.first,
      run.occurrences.first,
      EvaluationContext(
        policy: policy,
        asOf: DateTime.parse(scenario['asOf'] as String),
        location: tz.getLocation(scenario['timezone'] as String),
        employeeStatus: 'suspended',
      ),
    );
    expect(evaluation.status, 'INVALID');
    expect(evaluation.exceptions.map((item) => item.code), contains('EMPLOYEE_NOT_ACTIVE'));
    expect(evaluation.exceptions.map((item) => item.code), isNot(contains('ABSENT_NO_APPROVED_REASON')));
  });

  test('approved early checkout minutes reduce the unapproved early-leave amount', () {
    final scenario = (scenarios['scenarios'] as List)
        .cast<Map<String, dynamic>>()
        .firstWhere((item) => item['name'] == 'early_leave');
    final run = runScenario(scenario, policy);
    final evaluation = evaluateShift(
      run.shifts.first,
      run.occurrences.first,
      EvaluationContext(
        policy: policy,
        asOf: DateTime.parse(scenario['asOf'] as String),
        location: tz.getLocation(scenario['timezone'] as String),
        approvedEarlyCheckoutMinutes: 5,
      ),
    );
    expect(evaluation.minutes.earlyLeave, 25);
  });

  test('multiple unpaid breaks are accumulated without loss', () {
    final base = (scenarios['scenarios'] as List)
        .cast<Map<String, dynamic>>()
        .firstWhere((item) => item['name'] == 'unpaid_break');
    final scenario = Map<String, dynamic>.from(base)
      ..['events'] = [
        base['events'][0],
        {'eventId': 'break-1-start', 'type': 'BREAK_START', 'occurredAt': '2026-03-02T09:00:00.000Z', 'source': 'WEB'},
        {'eventId': 'break-1-end', 'type': 'BREAK_END', 'occurredAt': '2026-03-02T09:15:00.000Z', 'source': 'WEB'},
        {'eventId': 'break-2-start', 'type': 'BREAK_START', 'occurredAt': '2026-03-02T11:00:00.000Z', 'source': 'WEB'},
        {'eventId': 'break-2-end', 'type': 'BREAK_END', 'occurredAt': '2026-03-02T11:30:00.000Z', 'source': 'WEB'},
        base['events'][3],
      ];
    final run = runScenario(scenario, policy);
    expect(run.shifts.first.breakMinutes, 45);
    expect(run.shifts.first.workedMinutes, 435);
    expect(run.shifts.first.exceptions.map((item) => item.code), isNot(contains('DUPLICATE_BREAK_START')));
  });

  test('overlapping break starts block approval and retain the first break start', () {
    final base = (scenarios['scenarios'] as List)
        .cast<Map<String, dynamic>>()
        .firstWhere((item) => item['name'] == 'unpaid_break');
    final scenario = Map<String, dynamic>.from(base)
      ..['events'] = [
        base['events'][0],
        {'eventId': 'break-start-1', 'type': 'BREAK_START', 'occurredAt': '2026-03-02T09:00:00.000Z', 'source': 'WEB'},
        {'eventId': 'break-start-2', 'type': 'BREAK_START', 'occurredAt': '2026-03-02T09:15:00.000Z', 'source': 'WEB'},
        {'eventId': 'break-end', 'type': 'BREAK_END', 'occurredAt': '2026-03-02T09:30:00.000Z', 'source': 'WEB'},
        base['events'][3],
      ];
    final run = runScenario(scenario, policy);
    expect(run.shifts.first.breakMinutes, 30);
    expect(run.shifts.first.exceptions.map((item) => item.code), contains('DUPLICATE_BREAK_START'));
    expect(run.evaluations.first.minutes.approved, 0);
  });

  test('checkout with an open break requires manual review', () {
    final base = (scenarios['scenarios'] as List)
        .cast<Map<String, dynamic>>()
        .firstWhere((item) => item['name'] == 'unpaid_break');
    final scenario = Map<String, dynamic>.from(base)
      ..['events'] = [
        base['events'][0],
        {'eventId': 'break-start', 'type': 'BREAK_START', 'occurredAt': '2026-03-02T10:00:00.000Z', 'source': 'WEB'},
        base['events'][3],
      ];
    final run = runScenario(scenario, policy);
    expect(run.shifts.first.actualEnd, DateTime.utc(2026, 3, 2, 14));
    expect(run.shifts.first.exceptions.map((item) => item.code), contains('OPEN_BREAK_AT_CHECKOUT'));
    expect(run.evaluations.first.minutes.approved, 0);
  });

  for (final durationMinutes in [36 * 60, 96 * 60, 7 * 24 * 60]) {
    test('rotation schedule preserves ${durationMinutes ~/ 60}-hour shift duration', () {
      final assignment = ScheduleAssignment(
        id: 'rotation-$durationMinutes',
        employeeId: 'employee-long-shift',
        effectiveFrom: '2026-03-01',
        effectiveTo: null,
        policyVersion: 'policy-test',
        schedule: WorkSchedule(
          kind: 'ROTATION',
          timezone: 'Asia/Damascus',
          workDays: const [],
          segments: const [ShiftSegment(start: '08:00')],
          rotation: RotationRule(
            anchorDate: '2026-03-01',
            onDays: 1,
            offDays: 5,
            startTime: '08:00',
            shiftDurationMinutes: durationMinutes,
          ),
        ),
      );
      final occurrences = expandScheduleOccurrences(
        [assignment],
        '2026-03-01',
        '2026-03-01',
        tz.getLocation('Asia/Damascus'),
      );
      expect(occurrences, hasLength(1));
      expect(occurrences.single.scheduledMinutes, durationMinutes);
      expect(
        occurrences.single.end.difference(occurrences.single.start).inMinutes,
        durationMinutes,
      );
    });
  }

  for (final durationMinutes in [36 * 60, 96 * 60, 7 * 24 * 60]) {
    test('pairing keeps completed ${durationMinutes ~/ 60}-hour shifts intact', () {
      final location = tz.getLocation('Asia/Damascus');
      final assignment = ScheduleAssignment(
        id: 'paired-rotation-$durationMinutes',
        employeeId: 'employee-long-shift',
        effectiveFrom: '2026-03-01',
        effectiveTo: null,
        policyVersion: 'policy-test',
        schedule: WorkSchedule(
          kind: 'ROTATION',
          timezone: 'Asia/Damascus',
          workDays: const [],
          segments: const [ShiftSegment(start: '08:00')],
          rotation: RotationRule(
            anchorDate: '2026-03-01',
            onDays: 1,
            offDays: 5,
            startTime: '08:00',
            shiftDurationMinutes: durationMinutes,
          ),
        ),
      );
      final occurrences = expandScheduleOccurrences(
        [assignment],
        '2026-03-01',
        '2026-03-01',
        location,
      );
      final occurrence = occurrences.firstWhere((item) => item.date == '2026-03-01');
      final events = [
        RawTimeEvent(
          eventId: 'long-in',
          employeeId: assignment.employeeId,
          type: EventType.checkIn,
          occurredAt: occurrence.start,
          serverReceivedAt: occurrence.start,
          timezone: location.name,
          source: 'DEVICE',
          idempotencyKey: 'long-in-$durationMinutes',
          sequence: 1,
        ),
        RawTimeEvent(
          eventId: 'long-out',
          employeeId: assignment.employeeId,
          type: EventType.checkOut,
          occurredAt: occurrence.end,
          serverReceivedAt: occurrence.end,
          timezone: location.name,
          source: 'DEVICE',
          idempotencyKey: 'long-out-$durationMinutes',
          sequence: 2,
        ),
      ];
      final paired = pairEvents(
        occurrences,
        events,
        occurrence.end.add(const Duration(minutes: 1)),
        policy,
      );
      expect(paired.shifts, hasLength(1));
      expect(paired.shifts.single.status, 'COMPLETE');
      expect(paired.shifts.single.workedMinutes, durationMinutes);
    });
  }

  test('DST gap resolves forward', () {
    final resolved = localDateTimeToInstant('2026-03-08', '02:30', tz.getLocation('America/New_York'));
    expect(resolved.resolution, 'nonexistent');
    expect(resolved.instant.toUtc().toIso8601String(), '2026-03-08T07:30:00.000Z');
  });

  test('DST overlap resolves to the earlier instant', () {
    final resolved = localDateTimeToInstant('2026-11-01', '01:30', tz.getLocation('America/New_York'));
    expect(resolved.resolution, 'ambiguous');
    expect(resolved.instant.toUtc().toIso8601String(), '2026-11-01T05:30:00.000Z');
  });

  test('date keys reject impossible calendar dates', () {
    expect(isDateKey('2026-02-28'), isTrue);
    expect(isDateKey('2024-02-29'), isTrue);
    expect(isDateKey('2026-02-29'), isFalse);
    expect(isDateKey('2026-02-30'), isFalse);
    expect(isDateKey('2026-13-01'), isFalse);
    expect(isDateKey('2026-00-10'), isFalse);
  });

  test('Damascus keeps UTC+3', () {
    expect(zoneOffsetMs(DateTime.utc(2026, 7, 1, 12), tz.getLocation('Asia/Damascus')), 3 * 60 * 60 * 1000);
  });

  test('default late-checkout window stays aligned when policy grace changes', () {
    final assignment = ScheduleAssignment(
      id: 'late-window-default',
      employeeId: 'employee-window',
      effectiveFrom: '2026-03-01',
      effectiveTo: null,
      policyVersion: 'policy-test',
      schedule: WorkSchedule(
        kind: 'ROTATION',
        timezone: 'Asia/Damascus',
        workDays: const [],
        segments: const [ShiftSegment(start: '08:00')],
        rotation: RotationRule(
          anchorDate: '2026-03-01',
          onDays: 1,
          offDays: 5,
          startTime: '08:00',
          shiftDurationMinutes: 8 * 60,
        ),
      ),
    );
    final occurrence = expandScheduleOccurrences(
      [assignment],
      '2026-03-01',
      '2026-03-01',
      tz.getLocation('Asia/Damascus'),
    ).single;
    final at = occurrence.end.add(const Duration(minutes: 140));
    final event = RawTimeEvent(
      eventId: 'late-window-default',
      employeeId: assignment.employeeId,
      type: EventType.checkOut,
      occurredAt: at,
      serverReceivedAt: at,
      timezone: 'Asia/Damascus',
      source: 'DEVICE',
      idempotencyKey: 'late-window-default',
      sequence: 2,
    );
    final customPolicy = AttendancePolicy.fromJson({
      ...Map<String, dynamic>.from(scenarios['policy'] as Map),
      'overtimeGraceMinutes': 30,
    });
    expect(assignEventToOccurrence(event, [occurrence], customPolicy), isNull);
  });

  test('negative late-checkout window is clamped to zero', () {
    final assignment = ScheduleAssignment(
      id: 'late-window-negative',
      employeeId: 'employee-window',
      effectiveFrom: '2026-03-01',
      effectiveTo: null,
      policyVersion: 'policy-test',
      schedule: WorkSchedule(
        kind: 'ROTATION',
        timezone: 'Asia/Damascus',
        workDays: const [],
        segments: const [ShiftSegment(start: '08:00')],
        lateCheckOutWindowMinutes: -1,
        rotation: RotationRule(
          anchorDate: '2026-03-01',
          onDays: 1,
          offDays: 5,
          startTime: '08:00',
          shiftDurationMinutes: 8 * 60,
        ),
      ),
    );
    final occurrence = expandScheduleOccurrences(
      [assignment],
      '2026-03-01',
      '2026-03-01',
      tz.getLocation('Asia/Damascus'),
    ).single;
    final at = occurrence.end;
    final event = RawTimeEvent(
      eventId: 'late-window-boundary',
      employeeId: assignment.employeeId,
      type: EventType.checkOut,
      occurredAt: at,
      serverReceivedAt: at,
      timezone: 'Asia/Damascus',
      source: 'DEVICE',
      idempotencyKey: 'late-window-boundary',
      sequence: 2,
    );
    expect(
      assignEventToOccurrence(event, [occurrence], policy)?.occurrenceId,
      occurrence.occurrenceId,
    );
  });

}
