import { readFileSync } from "node:fs";
import { expandScheduleOccurrences } from "../../src/enterprise/schedules";
import { pairEvents } from "../../src/enterprise/pairing";
import { evaluateShift } from "../../src/enterprise/evaluation";
import { DEFAULT_POLICY, ENGINE_VERSION } from "../../src/enterprise/types";
import type {
  AttendancePolicy,
  EffectiveTimeEvent,
  ScheduleAssignment,
  ShiftEvaluation,
  ShiftOccurrence,
  ShiftRecord,
} from "../../src/enterprise/types";

export type ContractScenario = {
  name: string;
  description?: string;
  from: string;
  to: string;
  asOf: string;
  timezone: string;
  employeeStatus?: "active" | "suspended" | "terminated";
  holidayDates?: string[];
  leaveDays?: string[];
  assignments: Array<{
    id: string;
    effectiveFrom: string;
    effectiveTo: string | null;
    schedule: any;
  }>;
  events: Array<{
    eventId: string;
    type: EffectiveTimeEvent["type"];
    occurredAt: string;
    source?: EffectiveTimeEvent["source"];
    sequence?: number;
  }>;
};

export type ContractFile = {
  contractVersion: string;
  engineVersion: string;
  policy: AttendancePolicy;
  scenarios: ContractScenario[];
};

export type NormalisedResult = {
  occurrences: Array<{
    occurrenceId: string;
    start: string;
    end: string;
    scheduledMinutes: number;
    warnings: string[];
  }>;
  shifts: Array<{
    shiftId: string;
    status: string;
    scheduledStart: string;
    scheduledEnd: string;
    actualStart: string | null;
    actualEnd: string | null;
    workedMinutes: number;
    breakMinutes: number;
    calendarDays: string[];
    exceptions: string[];
  }>;
  evaluations: Array<{
    shiftId: string;
    status: string;
    shiftStatus: string;
    minutes: ShiftEvaluation["minutes"];
    exceptions: string[];
  }>;
};

export function loadContract(path: string): ContractFile {
  return JSON.parse(readFileSync(path, "utf8"));
}

function toAssignments(scenario: ContractScenario): ScheduleAssignment[] {
  return scenario.assignments.map((assignment) => ({
    id: assignment.id,
    employeeId: "emp-1",
    effectiveFrom: assignment.effectiveFrom,
    effectiveTo: assignment.effectiveTo,
    schedule: assignment.schedule,
    policyVersion: "policy-default-1.0.0",
    createdAt: "2026-01-01T00:00:00.000Z",
    createdBy: "contract",
    reason: "contract fixture",
    supersedesId: null,
  }));
}

function toEvents(scenario: ContractScenario): EffectiveTimeEvent[] {
  return scenario.events.map((event, index) => ({
    eventId: event.eventId,
    employeeId: "emp-1",
    type: event.type,
    occurredAt: event.occurredAt,
    serverReceivedAt: event.occurredAt,
    timezone: scenario.timezone,
    source: event.source || "WEB",
    provenance: {},
    idempotencyKey: `fixture-${event.eventId}`,
    scheduleAssignmentId: null,
    policyVersion: "policy-default-1.0.0",
    engineVersion: ENGINE_VERSION,
    sequence: event.sequence ?? index,
    createdAt: event.occurredAt,
    voided: false,
    amended: false,
    effectiveOccurredAt: event.occurredAt,
    effectiveType: event.type,
    corrections: [],
  }));
}

function round(value: number): number {
  return Math.round(value);
}

export function runScenario(scenario: ContractScenario, policy: AttendancePolicy = DEFAULT_POLICY): NormalisedResult {
  const assignments = toAssignments(scenario);
  const occurrences = expandScheduleOccurrences(assignments, scenario.from, scenario.to, scenario.timezone, 0);
  const pairing = pairEvents(occurrences, toEvents(scenario), new Date(scenario.asOf), policy);
  const occurrenceById = new Map(occurrences.map((item) => [item.occurrenceId, item]));
  const evaluations: ShiftEvaluation[] = [];
  for (const shift of pairing.shifts) {
    const occurrence = occurrenceById.get(shift.shiftId.split("#")[0]);
    if (!occurrence) continue;
    evaluations.push(
      evaluateShift(shift, occurrence, {
        policy,
        asOf: new Date(scenario.asOf),
        timezone: scenario.timezone,
        holidayDates: new Set(scenario.holidayDates || []),
        leaveDays: new Set(scenario.leaveDays || []),
        employeeStatus: scenario.employeeStatus || "active",
      }),
    );
  }
  return normalise(occurrences, pairing.shifts, evaluations);
}

export function normalise(
  occurrences: ShiftOccurrence[],
  shifts: ShiftRecord[],
  evaluations: ShiftEvaluation[],
): NormalisedResult {
  const sortedOccurrences = [...occurrences].sort((a, b) => a.start.getTime() - b.start.getTime());
  const sortedShifts = [...shifts].sort(
    (a, b) => a.scheduledStart.localeCompare(b.scheduledStart) || a.shiftId.localeCompare(b.shiftId),
  );
  return {
    occurrences: sortedOccurrences.map((occurrence) => ({
      occurrenceId: occurrence.occurrenceId,
      start: occurrence.start.toISOString(),
      end: occurrence.end.toISOString(),
      scheduledMinutes: occurrence.scheduledMinutes,
      warnings: [...new Set(occurrence.warnings)].sort(),
    })),
    shifts: sortedShifts.map((shift) => ({
      shiftId: shift.shiftId,
      status: shift.status,
      scheduledStart: shift.scheduledStart,
      scheduledEnd: shift.scheduledEnd,
      actualStart: shift.actualStart,
      actualEnd: shift.actualEnd,
      workedMinutes: shift.workedMinutes,
      breakMinutes: shift.breakMinutes,
      paidBreakMinutes: shift.paidBreakMinutes,
      unpaidBreakMinutes: shift.unpaidBreakMinutes,
      calendarDays: shift.calendarDays,
      exceptions: [...new Set(shift.exceptions.map((item) => item.code))].sort(),
    })),
    evaluations: evaluations
      .sort((a, b) => a.shiftId.localeCompare(b.shiftId))
      .map((evaluation) => ({
        shiftId: evaluation.shiftId,
        status: evaluation.status,
        shiftStatus: evaluation.shiftStatus,
        minutes: Object.fromEntries(
          Object.entries(evaluation.minutes).map(([key, value]) => [key, round(value)]),
        ) as ShiftEvaluation["minutes"],
        exceptions: [...new Set(evaluation.exceptions.map((item) => item.code))].sort(),
      })),
  };
}
