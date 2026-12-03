/// Shared attendance contract v1 — Dart mirror of
/// backend/src/enterprise/types.ts.
///
/// Keep field names and enum values identical to the TypeScript engine so the
/// same golden fixtures can be executed on both platforms.
library;

const String contractVersion = 'hadir.attendance.v1';
const String engineVersion = 'enterprise-attendance-1.0.0';
const String defaultPolicyVersion = 'policy-default-1.0.0';

enum EventType { checkIn, checkOut, breakStart, breakEnd, adjustment }

const Map<String, EventType> eventTypesByName = {
  'CHECK_IN': EventType.checkIn,
  'CHECK_OUT': EventType.checkOut,
  'BREAK_START': EventType.breakStart,
  'BREAK_END': EventType.breakEnd,
  'ADJUSTMENT': EventType.adjustment,
};

String eventTypeName(EventType type) =>
    eventTypesByName.entries.firstWhere((entry) => entry.value == type).key;

class RawTimeEvent {
  RawTimeEvent({
    required this.eventId,
    required this.employeeId,
    required this.type,
    required this.occurredAt,
    required this.serverReceivedAt,
    required this.timezone,
    required this.source,
    required this.idempotencyKey,
    required this.sequence,
    this.scheduleAssignmentId,
    this.voided = false,
    this.amended = false,
    this.effectiveOccurredAt,
    this.effectiveType,
    this.corrections = const [],
  });

  final String eventId;
  final String employeeId;
  final EventType type;
  final DateTime occurredAt;
  final DateTime serverReceivedAt;
  final String timezone;
  final String source;
  final String idempotencyKey;
  final int sequence;
  final String? scheduleAssignmentId;
  final bool voided;
  final bool amended;
  final DateTime? effectiveOccurredAt;
  final EventType? effectiveType;
  final List<EventCorrection> corrections;

  DateTime get effectiveAt => effectiveOccurredAt ?? occurredAt;
  EventType get effectiveKind => effectiveType ?? type;

  RawTimeEvent copyWith({bool? voided, bool? amended, DateTime? effectiveOccurredAt, EventType? effectiveType, List<EventCorrection>? corrections}) =>
      RawTimeEvent(
        eventId: eventId,
        employeeId: employeeId,
        type: type,
        occurredAt: occurredAt,
        serverReceivedAt: serverReceivedAt,
        timezone: timezone,
        source: source,
        idempotencyKey: idempotencyKey,
        sequence: sequence,
        scheduleAssignmentId: scheduleAssignmentId,
        voided: voided ?? this.voided,
        amended: amended ?? this.amended,
        effectiveOccurredAt: effectiveOccurredAt ?? this.effectiveOccurredAt,
        effectiveType: effectiveType ?? this.effectiveType,
        corrections: corrections ?? this.corrections,
      );
}

class EventCorrection {
  const EventCorrection({required this.correctionId, required this.eventId, required this.action, required this.reason, required this.actorId, required this.createdAt, this.replacementOccurredAt});
  final String correctionId;
  final String eventId;
  final String action;
  final String reason;
  final String actorId;
  final DateTime createdAt;
  final DateTime? replacementOccurredAt;
}

class ShiftSegment {
  const ShiftSegment({required this.start, this.end, this.durationMinutes, this.dayOffset = 0, this.breakMinutes = 0, this.paidBreak = false});
  final String start;
  final String? end;
  final int? durationMinutes;
  final int dayOffset;
  final int breakMinutes;
  final bool paidBreak;

  factory ShiftSegment.fromJson(Map<String, dynamic> json) => ShiftSegment(
        start: json['start'] as String? ?? '09:00',
        end: json['end'] as String?,
        durationMinutes: (json['durationMinutes'] as num?)?.toInt(),
        dayOffset: (json['dayOffset'] as num?)?.toInt() ?? 0,
        breakMinutes: (json['breakMinutes'] as num?)?.toInt() ?? 0,
        paidBreak: json['paidBreak'] == true,
      );
}

class RotationRule {
  const RotationRule({required this.anchorDate, required this.onDays, required this.offDays, required this.startTime, required this.shiftDurationMinutes});
  final String anchorDate;
  final int onDays;
  final int offDays;
  final String startTime;
  final int shiftDurationMinutes;

  factory RotationRule.fromJson(Map<String, dynamic> json) => RotationRule(
        anchorDate: json['anchorDate'] as String? ?? '',
        onDays: (json['onDays'] as num?)?.toInt() ?? 4,
        offDays: (json['offDays'] as num?)?.toInt() ?? 4,
        startTime: json['startTime'] as String? ?? '09:00',
        shiftDurationMinutes: (json['shiftDurationMinutes'] as num?)?.toInt() ?? 1440,
      );
}

class WorkSchedule {
  const WorkSchedule({required this.kind, required this.workDays, required this.segments, this.timezone, this.graceMinutes = 10, this.earlyLeaveGraceMinutes = 0, this.overtimeGraceMinutes = 15, this.earlyCheckInWindowMinutes = 120, this.lateCheckOutWindowMinutes = 135, this.maxShiftMinutes = 4320, this.rotation, this.requiredMinutes});

  final String kind;
  final List<int> workDays;
  final List<ShiftSegment> segments;
  final String? timezone;
  final int graceMinutes;
  final int earlyLeaveGraceMinutes;
  final int overtimeGraceMinutes;
  final int earlyCheckInWindowMinutes;
  final int lateCheckOutWindowMinutes;
  final int maxShiftMinutes;
  final RotationRule? rotation;
  final int? requiredMinutes;

  factory WorkSchedule.fromJson(Map<String, dynamic> json) {
    final flexible = json['flexible'] as Map<String, dynamic>?;
    return WorkSchedule(
      kind: (json['kind'] as String? ?? 'FIXED').toUpperCase(),
      workDays: ((json['workDays'] as List?) ?? const []).map((value) => (value as num).toInt()).toList(),
      segments: ((json['segments'] as List?) ?? const []).map((value) => ShiftSegment.fromJson(value as Map<String, dynamic>)).toList(),
      timezone: json['timezone'] as String?,
      graceMinutes: (json['graceMinutes'] as num?)?.toInt() ?? 10,
      earlyLeaveGraceMinutes: (json['earlyLeaveGraceMinutes'] as num?)?.toInt() ?? 0,
      overtimeGraceMinutes: (json['overtimeGraceMinutes'] as num?)?.toInt() ?? 15,
      earlyCheckInWindowMinutes: (json['earlyCheckInWindowMinutes'] as num?)?.toInt() ?? 120,
      lateCheckOutWindowMinutes: (json['lateCheckOutWindowMinutes'] as num?)?.toInt() ?? 135,
      maxShiftMinutes: (json['maxShiftMinutes'] as num?)?.toInt() ?? 4320,
      rotation: json['rotation'] == null ? null : RotationRule.fromJson(json['rotation'] as Map<String, dynamic>),
      requiredMinutes: (flexible?['requiredMinutes'] as num?)?.toInt(),
    );
  }
}

class ScheduleAssignment {
  const ScheduleAssignment({required this.id, required this.employeeId, required this.effectiveFrom, required this.effectiveTo, required this.schedule, required this.policyVersion});
  final String id;
  final String employeeId;
  final String effectiveFrom;
  final String? effectiveTo;
  final WorkSchedule schedule;
  final String policyVersion;
}

class ShiftOccurrence {
  const ShiftOccurrence({required this.occurrenceId, required this.employeeId, required this.scheduleAssignmentId, required this.occurrenceIndex, required this.date, required this.start, required this.end, required this.scheduledMinutes, required this.paidBreakMinutes, required this.unpaidBreakMinutes, required this.timezone, required this.schedule, required this.warnings});
  final String occurrenceId;
  final String employeeId;
  final String scheduleAssignmentId;
  final int occurrenceIndex;
  final String date;
  final DateTime start;
  final DateTime end;
  final int scheduledMinutes;
  final int paidBreakMinutes;
  final int unpaidBreakMinutes;
  final String timezone;
  final WorkSchedule schedule;
  final List<String> warnings;
}

class AttendancePolicy {
  const AttendancePolicy({required this.version, required this.graceMinutes, required this.earlyLeaveGraceMinutes, required this.overtimeGraceMinutes, required this.roundingMode, required this.roundingStepMinutes, required this.maxShiftMinutes, required this.absenceAfterMinutes, required this.nightStart, required this.nightEnd, required this.minimumOvertimeMinutes, required this.maximumOvertimeMinutes, required this.autoApprove});

  final String version;
  final int graceMinutes;
  final int earlyLeaveGraceMinutes;
  final int overtimeGraceMinutes;
  final String roundingMode;
  final int roundingStepMinutes;
  final int maxShiftMinutes;
  final int absenceAfterMinutes;
  final String nightStart;
  final String nightEnd;
  final int minimumOvertimeMinutes;
  final int maximumOvertimeMinutes;
  final bool autoApprove;

  factory AttendancePolicy.fromJson(Map<String, dynamic> json) {
    final rounding = (json['rounding'] as Map<String, dynamic>?) ?? const {};
    final night = (json['nightWindow'] as Map<String, dynamic>?) ?? const {};
    return AttendancePolicy(
      version: json['version'] as String? ?? defaultPolicyVersion,
      graceMinutes: (json['graceMinutes'] as num?)?.toInt() ?? 10,
      earlyLeaveGraceMinutes: (json['earlyLeaveGraceMinutes'] as num?)?.toInt() ?? 0,
      overtimeGraceMinutes: (json['overtimeGraceMinutes'] as num?)?.toInt() ?? 15,
      roundingMode: rounding['mode'] as String? ?? 'NONE',
      roundingStepMinutes: (rounding['stepMinutes'] as num?)?.toInt() ?? 1,
      maxShiftMinutes: (json['maxShiftMinutes'] as num?)?.toInt() ?? 4320,
      absenceAfterMinutes: (json['absenceAfterMinutes'] as num?)?.toInt() ?? 0,
      nightStart: night['start'] as String? ?? '22:00',
      nightEnd: night['end'] as String? ?? '06:00',
      minimumOvertimeMinutes: (json['minimumOvertimeMinutes'] as num?)?.toInt() ?? 0,
      maximumOvertimeMinutes: (json['maximumOvertimeMinutes'] as num?)?.toInt() ?? 240,
      autoApprove: json['autoApprove'] != false,
    );
  }
}

class AttendanceException {
  const AttendanceException({required this.code, required this.severity, required this.message, required this.eventIds, this.minutes});
  final String code;
  final String severity;
  final String message;
  final List<String> eventIds;
  final int? minutes;

  Map<String, dynamic> toJson() => {
        'code': code,
        'severity': severity,
        'message': message,
        'eventIds': eventIds,
        if (minutes != null) 'minutes': minutes,
      };
}

class ShiftRecord {
  ShiftRecord({required this.shiftId, required this.employeeId, required this.scheduleAssignmentId, required this.occurrenceIndex, required this.scheduledStart, required this.scheduledEnd, required this.actualStart, required this.actualEnd, required this.status, required this.breakMinutes, required this.paidBreakMinutes, required this.unpaidBreakMinutes, required this.workedMinutes, required this.eventIds, required this.exceptions, required this.calendarDays});
  final String shiftId;
  final String employeeId;
  final String scheduleAssignmentId;
  final int occurrenceIndex;
  final DateTime scheduledStart;
  final DateTime scheduledEnd;
  final DateTime? actualStart;
  final DateTime? actualEnd;
  final String status;
  final int breakMinutes;
  final int paidBreakMinutes;
  final int unpaidBreakMinutes;
  final int workedMinutes;
  final List<String> eventIds;
  final List<AttendanceException> exceptions;
  final List<String> calendarDays;
}

class EvaluationMinutes {
  EvaluationMinutes({this.scheduled = 0, this.actual = 0, this.expected = 0, this.estimated = 0, this.approved = 0, this.payable = 0, this.late = 0, this.earlyLeave = 0, this.overtime = 0, this.night = 0, this.holiday = 0});
  int scheduled;
  int actual;
  int expected;
  int estimated;
  int approved;
  int payable;
  int late;
  int earlyLeave;
  int overtime;
  int night;
  int holiday;

  Map<String, dynamic> toJson() => {
        'scheduled': scheduled,
        'actual': actual,
        'expected': expected,
        'estimated': estimated,
        'approved': approved,
        'payable': payable,
        'late': late,
        'earlyLeave': earlyLeave,
        'overtime': overtime,
        'night': night,
        'holiday': holiday,
      };
}

class ShiftEvaluation {
  ShiftEvaluation({required this.shiftId, required this.status, required this.shiftStatus, required this.minutes, required this.exceptions, required this.reasons, required this.scheduledStart, required this.scheduledEnd, required this.actualStart, required this.actualEnd, required this.employeeId, required this.scheduleAssignmentId, required this.timezone});
  final String shiftId;
  final String status;
  final String shiftStatus;
  final EvaluationMinutes minutes;
  final List<AttendanceException> exceptions;
  final List<String> reasons;
  final DateTime scheduledStart;
  final DateTime scheduledEnd;
  final DateTime? actualStart;
  final DateTime? actualEnd;
  final String employeeId;
  final String scheduleAssignmentId;
  final String timezone;
}
