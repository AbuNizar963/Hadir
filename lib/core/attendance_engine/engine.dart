/// Contract runner for the Dart mirror. The same fixtures that the TypeScript
/// engine executes are executed here and compared field by field.
library;

import 'dart:convert';

import 'package:timezone/timezone.dart' as tz;

import 'evaluation.dart';
import 'models.dart';
import 'pairing.dart';
import 'schedules.dart';

class ContractRun {
  const ContractRun(this.scenario, this.occurrences, this.shifts, this.evaluations);
  final Map<String, dynamic> scenario;
  final List<ShiftOccurrence> occurrences;
  final List<ShiftRecord> shifts;
  final List<ShiftEvaluation> evaluations;

  Map<String, dynamic> toJson() => {
        'occurrences': occurrences.map((item) => {
              'occurrenceId': item.occurrenceId,
              'start': iso(item.start),
              'end': iso(item.end),
              'scheduledMinutes': item.scheduledMinutes,
              'warnings': item.warnings,
            }).toList(),
        'shifts': shifts.map((item) => {
              'shiftId': item.shiftId,
              'status': item.status,
              'scheduledStart': iso(item.scheduledStart),
              'scheduledEnd': iso(item.scheduledEnd),
              'actualStart': item.actualStart == null ? null : iso(item.actualStart!),
              'actualEnd': item.actualEnd == null ? null : iso(item.actualEnd!),
              'workedMinutes': item.workedMinutes,
              'breakMinutes': item.breakMinutes,
              'paidBreakMinutes': item.paidBreakMinutes,
              'unpaidBreakMinutes': item.unpaidBreakMinutes,
              'calendarDays': item.calendarDays,
              'exceptions': item.exceptions.map((exception) => exception.code).toSet().toList()..sort(),
            }).toList(),
        'evaluations': evaluations.map((item) => {
              'shiftId': item.shiftId,
              'status': item.status,
              'shiftStatus': item.shiftStatus,
              'minutes': item.minutes.toJson(),
              'exceptions': item.exceptions.map((exception) => exception.code).toSet().toList()..sort(),
            }).toList(),
      };
}

String iso(DateTime instant) => instant.toUtc().toIso8601String();

DateTime parseInstant(String value) => DateTime.parse(value).toUtc();

AttendancePolicy policyFromJson(Map<String, dynamic> json) => AttendancePolicy.fromJson(json);

ScheduleAssignment assignmentFromJson(Map<String, dynamic> json, AttendancePolicy policy) => ScheduleAssignment(
      id: json['id'] as String,
      employeeId: 'emp-1',
      effectiveFrom: json['effectiveFrom'] as String,
      effectiveTo: json['effectiveTo'] as String?,
      schedule: WorkSchedule.fromJson(json['schedule'] as Map<String, dynamic>),
      policyVersion: policy.version,
    );

RawTimeEvent eventFromJson(Map<String, dynamic> json, String timezone, int index, AttendancePolicy policy) {
  final type = eventTypesByName[(json['type'] as String).toUpperCase()] ?? EventType.checkIn;
  final occurredAt = parseInstant(json['occurredAt'] as String);
  return RawTimeEvent(
    eventId: json['eventId'] as String,
    employeeId: 'emp-1',
    type: type,
    occurredAt: occurredAt,
    serverReceivedAt: occurredAt,
    timezone: timezone,
    source: (json['source'] as String?) ?? 'WEB',
    idempotencyKey: 'fixture-${json['eventId']}',
    sequence: (json['sequence'] as num?)?.toInt() ?? index,
  );
}

ContractRun runScenario(Map<String, dynamic> scenario, AttendancePolicy policy) {
  final timezone = scenario['timezone'] as String;
  final location = tz.getLocation(timezone);
  final assignments = (scenario['assignments'] as List).map((value) => assignmentFromJson(value as Map<String, dynamic>, policy)).toList();
  final occurrences = expandScheduleOccurrences(assignments, scenario['from'] as String, scenario['to'] as String, location, lookbackDays: 0);
  final events = (scenario['events'] as List? ?? const []).asMap().entries.map((entry) => eventFromJson(entry.value as Map<String, dynamic>, timezone, entry.key, policy)).toList();
  final asOf = parseInstant(scenario['asOf'] as String);
  final pairing = pairEvents(occurrences, events, asOf, policy);
  final byId = {for (final occurrence in occurrences) occurrence.occurrenceId: occurrence};
  final evaluations = <ShiftEvaluation>[];
  for (final shift in pairing.shifts) {
    final baseId = shift.shiftId.split('#').first;
    final occurrence = byId[baseId];
    if (occurrence == null) continue;
    evaluations.add(evaluateShift(
      shift,
      occurrence,
      EvaluationContext(
        policy: policy,
        asOf: asOf,
        location: location,
        holidayDates: ((scenario['holidayDates'] as List?) ?? const []).map((value) => value as String).toSet(),
        leaveDays: ((scenario['leaveDays'] as List?) ?? const []).map((value) => value as String).toSet(),
        employeeStatus: (scenario['employeeStatus'] as String?) ?? 'active',
      ),
    ));
  }
  occurrences.sort((a, b) {
    final byStart = a.start.compareTo(b.start);
    return byStart != 0 ? byStart : a.occurrenceId.compareTo(b.occurrenceId);
  });
  pairing.shifts.sort((a, b) {
    final byStart = iso(a.scheduledStart).compareTo(iso(b.scheduledStart));
    return byStart != 0 ? byStart : a.shiftId.compareTo(b.shiftId);
  });
  evaluations.sort((a, b) => a.shiftId.compareTo(b.shiftId));
  return ContractRun(scenario, occurrences, pairing.shifts, evaluations);
}

Map<String, dynamic> loadJson(String text) => jsonDecode(text) as Map<String, dynamic>;
