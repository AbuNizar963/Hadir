/**
 * Hadir enterprise attendance engine — shared data contract (v1).
 *
 * This module is intentionally free of Cloudflare/Firebase imports so the same
 * contract can be mirrored by the Flutter client and exercised by pure tests.
 */

export const CONTRACT_VERSION = "hadir.attendance.v1";
export const ENGINE_VERSION = "enterprise-attendance-1.0.2";
export const DEFAULT_POLICY_VERSION = "policy-default-1.0.0";

export type EventType =
  | "CHECK_IN"
  | "CHECK_OUT"
  | "BREAK_START"
  | "BREAK_END"
  | "ADJUSTMENT";

export type EventSource =
  | "WEB"
  | "MOBILE"
  | "DEVICE"
  | "ADMIN"
  | "VIP"
  | "AUTO"
  | "IMPORT"
  | "CORRECTION";

export const EVENT_TYPES: readonly EventType[] = [
  "CHECK_IN",
  "CHECK_OUT",
  "BREAK_START",
  "BREAK_END",
  "ADJUSTMENT",
];

export const EVENT_SOURCES: readonly EventSource[] = [
  "WEB",
  "MOBILE",
  "DEVICE",
  "ADMIN",
  "VIP",
  "AUTO",
  "IMPORT",
  "CORRECTION",
];

export type EventProvenance = {
  actorId?: string;
  actorName?: string;
  actorRole?: string;
  ruleId?: string;
  ruleVersion?: string;
  timezoneChangeId?: string | null;
  deviceId?: string;
  requestId?: string;
  ip?: string;
  note?: string;
};

export type RawTimeEvent = {
  eventId: string;
  employeeId: string;
  type: EventType;
  /** Absolute instant of the event, ISO-8601 with Z. Never a local wall time. */
  occurredAt: string;
  /** Absolute instant the server accepted the event. */
  serverReceivedAt: string;
  /** IANA zone that was effective at occurredAt (kept for audit, not conversion). */
  timezone: string;
  source: EventSource;
  provenance: EventProvenance;
  idempotencyKey: string;
  /** Schedule assignment in force at occurredAt, resolved server-side. */
  scheduleAssignmentId?: string | null;
  policyVersion: string;
  engineVersion: string;
  sequence: number;
  createdAt: string;
};

export type CorrectionAction = "VOID" | "AMEND";

export type EventCorrection = {
  correctionId: string;
  eventId: string;
  action: CorrectionAction;
  reason: string;
  actorId: string;
  actorName: string;
  createdAt: string;
  /** For AMEND: replacement occurredAt (absolute instant) and/or type. */
  replacement?: {
    occurredAt?: string;
    type?: EventType;
    note?: string;
  } | null;
};

export type EffectiveTimeEvent = RawTimeEvent & {
  voided: boolean;
  amended: boolean;
  effectiveOccurredAt: string;
  effectiveType: EventType;
  corrections: EventCorrection[];
};

export type ShiftKind =
  | "FIXED"
  | "FLEXIBLE"
  | "ROTATION"
  | "SPLIT"
  | "ON_CALL";

export type ShiftSegment = {
  /** Local wall-clock time "HH:mm" in the schedule zone. */
  start: string;
  /** Local wall-clock time "HH:mm". When end <= start the segment crosses midnight. */
  end?: string;
  /** Explicit duration; used for 24/36/48/72h shifts. Overrides end. */
  durationMinutes?: number;
  /** Days to add to the occurrence date before the segment starts. */
  dayOffset?: number;
  /** Unpaid break inside the segment, in minutes. */
  breakMinutes?: number;
  paidBreak?: boolean;
};

export type RotationRule = {
  /** First day of the on/off cycle, local date "YYYY-MM-DD". */
  anchorDate: string;
  onDays: number;
  offDays: number;
  startTime: string;
  /** Length of every rotation shift; supports 24/36/48/72h and longer. */
  shiftDurationMinutes: number;
  /** Snapshot of daily-attendance options used by the legacy attendance adapter. */
  dailyAttendanceEnabled?: boolean;
  dailyAttendanceTime?: string | null;
  dailyAttendanceGraceMinutes?: number;
};

export type FlexibleRule = {
  requiredMinutes: number;
  coreStart?: string;
  coreEnd?: string;
};

export type WorkSchedule = {
  kind: ShiftKind;
  timezone?: string;
  /** 0=Sunday ... 6=Saturday. Empty means every day. */
  workDays: number[];
  segments: ShiftSegment[];
  graceMinutes?: number;
  earlyLeaveGraceMinutes?: number;
  overtimeGraceMinutes?: number;
  earlyCheckInWindowMinutes?: number;
  lateCheckOutWindowMinutes?: number;
  maxShiftMinutes?: number;
  rotation?: RotationRule;
  flexible?: FlexibleRule;
};

export type ScheduleAssignment = {
  id: string;
  employeeId: string;
  /** Inclusive local date "YYYY-MM-DD". */
  effectiveFrom: string;
  /** Inclusive local date "YYYY-MM-DD"; null means open-ended. */
  effectiveTo: string | null;
  schedule: WorkSchedule;
  policyVersion: string;
  createdAt: string;
  createdBy: string;
  reason: string;
  supersedesId?: string | null;
};

export type TimeZoneChange = {
  id: string;
  timezone: string;
  /** Absolute instant from which this zone applies. */
  effectiveFrom: string;
  effectiveTo: string | null;
  reason: string;
  changedBy: string;
  createdAt: string;
};

export type AttendancePolicy = {
  version: string;
  /** Allowed minutes after the scheduled start before the arrival is late. */
  graceMinutes: number;
  earlyLeaveGraceMinutes: number;
  overtimeGraceMinutes: number;
  /** Rounding applied to payable minutes. */
  rounding: {
    mode: "NONE" | "NEAREST";
    stepMinutes: number;
  };
  /** Open shifts beyond this duration are flagged OVERDUE_OPEN_SHIFT. */
  maxShiftMinutes: number;
  /** Minutes after start before an employee with no check-in is ABSENT. */
  absenceAfterMinutes: number;
  nightWindow: { start: string; end: string };
  /** Minimum overtime that becomes payable after rounding/approval. */
  minimumOvertimeMinutes: number;
  maximumOvertimeMinutes: number;
  autoApprove: boolean;
};

export const DEFAULT_POLICY: AttendancePolicy = {
  version: DEFAULT_POLICY_VERSION,
  graceMinutes: 10,
  earlyLeaveGraceMinutes: 0,
  overtimeGraceMinutes: 15,
  rounding: { mode: "NONE", stepMinutes: 1 },
  maxShiftMinutes: 4320,
  absenceAfterMinutes: 0,
  nightWindow: { start: "22:00", end: "06:00" },
  minimumOvertimeMinutes: 0,
  maximumOvertimeMinutes: 240,
  autoApprove: true,
};

export type ExceptionSeverity = "INFO" | "WARNING" | "BLOCKING";

export type AttendanceException = {
  code: string;
  severity: ExceptionSeverity;
  message: string;
  eventIds: string[];
  minutes?: number;
};

export type ShiftStatus =
  | "COMPLETE"
  | "OPEN"
  | "MISSING_CHECK_OUT"
  | "OVERDUE_OPEN_SHIFT"
  | "NO_SHOW"
  | "SCHEDULED"
  | "INVALID";

export type ShiftOccurrence = {
  occurrenceId: string;
  employeeId: string;
  scheduleAssignmentId: string;
  occurrenceIndex: number;
  /** Base attendance date for the occurrence; a segment may start later via dayOffset. */
  date: string;
  start: Date;
  end: Date;
  scheduledMinutes: number;
  paidBreakMinutes: number;
  unpaidBreakMinutes: number;
  timezone: string;
  schedule: WorkSchedule;
  workDay: boolean;
  warnings: string[];
};

export type ShiftRecord = {
  shiftId: string;
  employeeId: string;
  scheduleAssignmentId: string;
  occurrenceIndex: number;
  scheduledStart: string;
  scheduledEnd: string;
  actualStart: string | null;
  actualEnd: string | null;
  status: ShiftStatus;
  /** Effective break time: observed break events, or the scheduled fallback when none exist. */
  breakMinutes: number;
  /** Portion of effective break time covered by the schedule's paid-break allowance. */
  paidBreakMinutes: number;
  /** Portion of effective break time deducted from worked time. */
  unpaidBreakMinutes: number;
  workedMinutes: number;
  eventIds: string[];
  exceptions: AttendanceException[];
  /** Calendar days (system zone) touched by the shift. */
  calendarDays: string[];
  /** True when the shift is open and the projection is not a real checkout. */
  projected: boolean;
};

export type EvaluationStatus =
  | "PRESENT"
  | "LATE"
  | "ABSENT"
  | "OPEN_SHIFT"
  | "NOT_STARTED"
  | "REST"
  | "LEAVE"
  | "HOLIDAY"
  | "INVALID";

export type EvaluationMinutes = {
  scheduled: number;
  actual: number;
  expected: number;
  estimated: number;
  approved: number;
  payable: number;
  late: number;
  earlyLeave: number;
  overtime: number;
  night: number;
  holiday: number;
};

export type ShiftEvaluation = {
  contractVersion: string;
  engineVersion: string;
  policyVersion: string;
  employeeId: string;
  shiftId: string;
  scheduleAssignmentId: string;
  timezone: string;
  evaluatedAsOf: string;
  scheduledStart: string;
  scheduledEnd: string;
  actualStart: string | null;
  actualEnd: string | null;
  status: EvaluationStatus;
  shiftStatus: ShiftStatus;
  minutes: EvaluationMinutes;
  exceptions: AttendanceException[];
  provenance: {
    eventIds: string[];
    correctionIds: string[];
    timezoneChangeId: string | null;
    inputsHash: string;
    computedAt: string;
  };
  /** Human-readable reasons behind the result, in Arabic. */
  reasons: string[];
};

export type DayStatusRow = {
  employeeId: string;
  employeeName: string;
  jobNumber: string;
  attendanceDay: string;
  status: EvaluationStatus;
  scheduled: boolean;
  actualStart: string | null;
  actualEnd: string | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  minutes: EvaluationMinutes;
  exceptions: string[];
  shiftIds: string[];
};

export type DailyActivityRow = {
  eventId: string;
  employeeId: string;
  type: EventType;
  occurredAt: string;
  localTime: string;
  timezone: string;
  source: EventSource;
  deviceId: string | null;
  /** Actual paired shift identifier; null when the event has not been paired. */
  shiftId: string | null;
  /** Effective schedule assignment; not interchangeable with shiftId. */
  scheduleAssignmentId: string | null;
  voided: boolean;
  amended: boolean;
};

export type HoursReportRow = {
  employeeId: string;
  attendanceDay: string;
  shifts: number;
  minutes: EvaluationMinutes;
};

export type EvaluationRecord = {
  id: string;
  employeeId: string;
  shiftId: string;
  attendanceDay: string;
  version: number;
  supersedesId: string | null;
  reason: string;
  result: ShiftEvaluation;
  computedAt: string;
  asOf: string;
  engineVersion: string;
  policyVersion: string;
  timezone: string;
  inputsHash: string;
  diff: EvaluationDiff | null;
};

export type EvaluationDiff = {
  previousEvaluationId: string;
  changed: string[];
  minutesDelta: Partial<Record<keyof EvaluationMinutes, number>>;
  statusBefore: EvaluationStatus | null;
  statusAfter: EvaluationStatus;
};

export type IngestEventInput = {
  eventId?: string;
  employeeId: string;
  type: EventType;
  occurredAt: string;
  serverReceivedAt?: string;
  timezone?: string;
  source: EventSource;
  provenance?: EventProvenance;
  idempotencyKey: string;
  scheduleAssignmentId?: string | null;
  policyVersion?: string;
  sequence?: number;
  createdAt?: string;
};

export const ATTENDANCE_DAY_STATUSES: readonly EvaluationStatus[] = [
  "PRESENT",
  "LATE",
  "ABSENT",
  "OPEN_SHIFT",
  "NOT_STARTED",
  "REST",
  "LEAVE",
  "HOLIDAY",
  "INVALID",
];
