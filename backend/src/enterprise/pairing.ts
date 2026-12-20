/**
 * Deterministic check-in/check-out pairing.
 *
 * Rules (documented in docs/enterprise-attendance/ARCHITECTURE.md):
 * - events are paired inside a scheduled shift occurrence, never by calendar
 *   day, so a shift can cross midnight or last 24/36/48/72+ hours;
 * - a second CHECK_IN while a shift is open is retained and flagged as
 *   DUPLICATE_CHECK_IN; the first check-in remains authoritative;
 * - a CHECK_OUT without a CHECK_IN is kept as an exception, never invented into
 *   a complete shift;
 * - a missing CHECK_OUT leaves the shift open; no midnight or schedule-end
 *   checkout is fabricated.
 */
import { dayKey, minutesBetween } from "./time";
import type {
  AttendanceException,
  AttendancePolicy,
  EffectiveTimeEvent,
  ShiftOccurrence,
  ShiftRecord,
} from "./types";

export type PairingResult = {
  shifts: ShiftRecord[];
  unassigned: EffectiveTimeEvent[];
  exceptions: AttendanceException[];
};

type MutableShift = {
  occurrence: ShiftOccurrence;
  index: number;
  checkIn: EffectiveTimeEvent | null;
  checkOut: EffectiveTimeEvent | null;
  breakStart: EffectiveTimeEvent | null;
  breakMinutes: number;
  eventIds: string[];
  exceptions: AttendanceException[];
  invalidOrder: boolean;
};

function exception(
  code: string,
  severity: AttendanceException["severity"],
  message: string,
  eventIds: string[],
  minutes?: number,
): AttendanceException {
  return { code, severity, message, eventIds, ...(minutes === undefined ? {} : { minutes }) };
}

function assignmentWindow(
  occurrence: ShiftOccurrence,
  policy: AttendancePolicy,
): { from: number; to: number } {
  const schedule = occurrence.schedule;
  const early = Math.max(0, Number(schedule.earlyCheckInWindowMinutes ?? 120)) * 60_000;
  const late = Math.max(
    0,
    Number(schedule.lateCheckOutWindowMinutes ?? 135),
  ) * 60_000;
  return {
    from: occurrence.start.getTime() - early,
    to: occurrence.end.getTime() + late,
  };
}

/**
 * Pick the occurrence an event belongs to. For back-to-back or overlapping
 * occurrences (24h rotations), the occurrence with the latest start that
 * contains the event wins; otherwise the nearest window is used.
 */
export function assignEventToOccurrence(
  event: EffectiveTimeEvent,
  occurrences: ShiftOccurrence[],
  policy: AttendancePolicy,
): ShiftOccurrence | null {
  const at = new Date(event.effectiveOccurredAt).getTime();
  if (!Number.isFinite(at)) return null;
  const candidates = occurrences.filter((occurrence) => {
    const window = assignmentWindow(occurrence, policy);
    return at >= window.from && at <= window.to;
  });
  if (!candidates.length) return null;
  const containing = candidates.filter(
    (occurrence) => at >= occurrence.start.getTime() && at < occurrence.end.getTime(),
  );
  const pool = containing.length ? containing : candidates;
  return pool.sort((a, b) => {
    const distanceA = Math.min(Math.abs(at - a.start.getTime()), Math.abs(at - a.end.getTime()));
    const distanceB = Math.min(Math.abs(at - b.start.getTime()), Math.abs(at - b.end.getTime()));
    return distanceA - distanceB || b.start.getTime() - a.start.getTime();
  })[0];
}

type ScheduleGap = {
  key: string;
  previous: ShiftOccurrence;
  next: ShiftOccurrence;
  start: number;
  end: number;
};

/**
 * Find a real rest interval between two consecutive occurrences for the same
 * employee. Assignment grace windows must not turn a split-shift rest interval
 * into an implicit work occurrence.
 */
function findInterOccurrenceGap(
  at: number,
  occurrences: ShiftOccurrence[],
): ScheduleGap | null {
  const ordered = [...occurrences].sort(
    (a, b) => a.start.getTime() - b.start.getTime(),
  );
  for (let index = 0; index < ordered.length - 1; index += 1) {
    const previous = ordered[index];
    const next = ordered[index + 1];
    if (previous.employeeId !== next.employeeId) continue;
    const start = previous.end.getTime();
    const end = next.start.getTime();
    if (end > start && at >= start && at < end) {
      return {
        key: `${previous.occurrenceId}::${next.occurrenceId}`,
        previous,
        next,
        start,
        end,
      };
    }
  }
  return null;
}

function finaliseShift(
  shift: MutableShift,
  asOf: Date,
  policy: AttendancePolicy,
): ShiftRecord {
  const occurrence = shift.occurrence;
  const exceptions = [...shift.exceptions];
  const scheduledEnd = occurrence.end;
  const policyMaxShiftMs = Math.max(60, policy.maxShiftMinutes) * 60_000;
  const scheduledDurationMs = scheduledEnd.getTime() - occurrence.start.getTime();
  // A deliberately scheduled long rotation must not become overdue before its
  // scheduled end. For shifts longer than the policy limit, the policy limit
  // becomes the allowed overrun after the scheduled end.
  const maxShiftEnd = scheduledDurationMs > policyMaxShiftMs
    ? scheduledEnd.getTime() + policyMaxShiftMs
    : occurrence.start.getTime() + policyMaxShiftMs;
  const isOpen = !!shift.checkIn && !shift.checkOut;
  let status: ShiftRecord["status"];
  if (!shift.checkIn) {
    const absenceAt = occurrence.start.getTime() + Math.max(0, policy.absenceAfterMinutes) * 60_000;
    status = asOf.getTime() >= absenceAt ? "NO_SHOW" : "SCHEDULED";
    if (status === "NO_SHOW") {
      exceptions.push(
        exception(
          "MISSING_CHECK_IN",
          "WARNING",
          "لا يوجد تسجيل حضور لهذه المناوبة",
          [],
        ),
      );
    }
  } else if (shift.invalidOrder) {
    status = "INVALID";
  } else if (isOpen) {
    const overdue = asOf.getTime() >= Math.min(maxShiftEnd, scheduledEnd.getTime() + 24 * 60 * 60_000);
    if (asOf.getTime() >= maxShiftEnd) {
      status = "OVERDUE_OPEN_SHIFT";
      exceptions.push(
        exception(
          "OVERDUE_OPEN_SHIFT",
          "BLOCKING",
          "مناوبة مفتوحة تجاوزت المدة القصوى دون تسجيل خروج",
          shift.eventIds,
        ),
      );
    } else if (overdue) {
      status = "MISSING_CHECK_OUT";
      exceptions.push(
        exception(
          "MISSING_CHECK_OUT",
          "WARNING",
          "لم يُسجَّل انصراف؛ المناوبة ما زالت مفتوحة",
          shift.eventIds,
        ),
      );
    } else {
      status = "OPEN";
      exceptions.push(
        exception("OPEN_SHIFT", "INFO", "المناوبة مفتوحة قيد التنفيذ", shift.eventIds),
      );
    }
  } else {
    status = "COMPLETE";
  }

  const start = shift.checkIn ? new Date(shift.checkIn.effectiveOccurredAt) : null;
  const end = shift.checkOut ? new Date(shift.checkOut.effectiveOccurredAt) : null;
  const scheduledBreakMinutes =
    occurrence.paidBreakMinutes + occurrence.unpaidBreakMinutes;
  const effectiveBreakMinutes =
    shift.breakMinutes > 0 ? shift.breakMinutes : scheduledBreakMinutes;
  const paidBreakMinutes = Math.min(
    effectiveBreakMinutes,
    occurrence.paidBreakMinutes,
  );
  const unpaidBreakMinutes = Math.max(
    0,
    effectiveBreakMinutes - paidBreakMinutes,
  );
  let workedMinutes = 0;
  if (start && end && end.getTime() >= start.getTime()) {
    workedMinutes = Math.max(
      0,
      Math.round((end.getTime() - start.getTime()) / 60_000) - unpaidBreakMinutes,
    );
  }

  const calendarDays = new Set<string>();
  if (start && end) {
    let cursor = start.getTime();
    while (cursor <= end.getTime()) {
      calendarDays.add(dayKey(cursor, occurrence.timezone));
      cursor += 6 * 60 * 60_000;
    }
    calendarDays.add(dayKey(end, occurrence.timezone));
  } else if (start) {
    calendarDays.add(dayKey(start, occurrence.timezone));
  }

  return {
    shiftId:
      shift.index === 0
        ? occurrence.occurrenceId
        : `${occurrence.occurrenceId}#${shift.index}`,
    employeeId: occurrence.employeeId,
    scheduleAssignmentId: occurrence.scheduleAssignmentId,
    occurrenceIndex: occurrence.occurrenceIndex,
    scheduledStart: occurrence.start.toISOString(),
    scheduledEnd: occurrence.end.toISOString(),
    actualStart: start ? start.toISOString() : null,
    actualEnd: end ? end.toISOString() : null,
    status,
    breakMinutes: effectiveBreakMinutes,
    paidBreakMinutes,
    unpaidBreakMinutes,
    workedMinutes,
    eventIds: [...new Set(shift.eventIds)],
    exceptions,
    calendarDays: [...calendarDays].sort(),
    projected: false,
  };
}

export function pairEvents(
  occurrences: ShiftOccurrence[],
  events: EffectiveTimeEvent[],
  asOf: Date,
  policy: AttendancePolicy,
): PairingResult {
  const sorted = [...events].sort((a, b) => {
    const at = new Date(a.effectiveOccurredAt).getTime();
    const bt = new Date(b.effectiveOccurredAt).getTime();
    return at - bt || a.sequence - b.sequence || a.eventId.localeCompare(b.eventId);
  });

  const gapContainingUnassignedCheckIn = new Set<string>();
  const byOccurrence = new Map<string, EffectiveTimeEvent[]>();
  const unassigned: EffectiveTimeEvent[] = [];
  const openCheckInByOccurrence = new Map<string, number>();
  for (const event of sorted) {
    const at = new Date(event.effectiveOccurredAt).getTime();
    const gap = Number.isFinite(at)
      ? findInterOccurrenceGap(at, occurrences)
      : null;
    let occurrence: ShiftOccurrence | null = null;

    if (gap) {
      // The configured grace period permits a short early arrival at the
      // next segment. A check-in farther inside the rest interval is not a
      // work occurrence and its matching gap checkout must not extend either
      // adjacent segment.
      if (gapContainingUnassignedCheckIn.has(gap.key)) {
        // Keep the gap-local check-in and its matching checkout unassigned,
        // but do not let that completed pair suppress a later valid arrival
        // inside the next segment's configured early-check-in window.
        unassigned.push(event);
        if (event.effectiveType === "CHECK_OUT") {
          gapContainingUnassignedCheckIn.delete(gap.key);
        }
        continue;
      }

      if (event.effectiveType === "CHECK_IN") {
        const policyEarlyGrace = Math.max(0, policy.graceMinutes);
        const scheduleEarlyWindow =
          gap.next.schedule.earlyCheckInWindowMinutes == null
            ? policyEarlyGrace
            : Math.max(0, gap.next.schedule.earlyCheckInWindowMinutes);
        const earlyArrivalWindowMs =
          Math.min(policyEarlyGrace, scheduleEarlyWindow) * 60_000;
        if (at >= gap.end - earlyArrivalWindowMs) {
          occurrence = gap.next;
        } else {
          gapContainingUnassignedCheckIn.add(gap.key);
          unassigned.push(event);
          continue;
        }
      } else if (event.effectiveType === "CHECK_OUT") {
        // Preserve a genuine late checkout for a segment that was already
        // opened before the rest interval. Never attach a gap checkout to the
        // next segment merely because its grace window overlaps the gap.
        occurrence = occurrences
          .filter(
            (item) =>
              item.employeeId === event.employeeId &&
              item.end.getTime() <= gap.start &&
              openCheckInByOccurrence.has(item.occurrenceId) &&
              assignEventToOccurrence(event, [item], policy) === item,
          )
          .sort(
            (a, b) =>
              (openCheckInByOccurrence.get(b.occurrenceId) || 0) -
              (openCheckInByOccurrence.get(a.occurrenceId) || 0),
          )[0] || null;
      }
      if (!occurrence) {
        unassigned.push(event);
        continue;
      }
    } else {
      occurrence = assignEventToOccurrence(event, occurrences, policy);
    }

    if (event.effectiveType === "CHECK_OUT" && !gap) {
      // Back-to-back shifts share a boundary (e.g. 24h rotations). A checkout
      // shortly after the boundary belongs to the shift that still has an open
      // check-in, not to the shift that just started.
      const at = new Date(event.effectiveOccurredAt).getTime();
      const withOpenCheckIn = occurrences
        .filter((item) => {
          const window = assignmentWindow(item, policy);
          return openCheckInByOccurrence.has(item.occurrenceId) && at >= window.from && at <= window.to;
        })
        .sort(
          (a, b) =>
            (openCheckInByOccurrence.get(b.occurrenceId) || 0) -
            (openCheckInByOccurrence.get(a.occurrenceId) || 0),
        );
      if (withOpenCheckIn.length) occurrence = withOpenCheckIn[0];
    }
    if (!occurrence) {
      unassigned.push(event);
      continue;
    }
    if (event.effectiveType === "CHECK_IN") {
      // Keep the first open check-in authoritative, matching the pairing
      // state machine's DUPLICATE_CHECK_IN rule.
      if (!openCheckInByOccurrence.has(occurrence.occurrenceId)) {
        openCheckInByOccurrence.set(occurrence.occurrenceId, at);
      }
    } else if (event.effectiveType === "CHECK_OUT") {
      openCheckInByOccurrence.delete(occurrence.occurrenceId);
    }
    const list = byOccurrence.get(occurrence.occurrenceId) || [];
    list.push(event);
    byOccurrence.set(occurrence.occurrenceId, list);
  }

  const shifts: ShiftRecord[] = [];
  for (const occurrence of occurrences) {
    const occurrenceEvents = byOccurrence.get(occurrence.occurrenceId) || [];
    const mutable: MutableShift[] = [
      {
        occurrence,
        index: 0,
        checkIn: null,
        checkOut: null,
        breakStart: null,
        breakMinutes: 0,
        eventIds: [],
        exceptions: [],
        invalidOrder: false,
      },
    ];
    const open: MutableShift[] = [];

    for (const event of occurrenceEvents) {
      const current = open[open.length - 1];
      if (event.effectiveType === "CHECK_IN") {
        if (current) {
          // First check-in wins. A repeated check-in is preserved and flagged,
          // but it never opens a second shift or moves the arrival time.
          current.exceptions.push(
            exception(
              "DUPLICATE_CHECK_IN",
              "WARNING",
              "تسجيل دخول مكرر قبل تسجيل الخروج؛ تم اعتماد أول تسجيل",
              [...current.eventIds, event.eventId],
            ),
          );
          current.eventIds.push(event.eventId);
          continue;
        }
        const shift: MutableShift = {
          occurrence,
          index: mutable.filter((item) => item.checkIn).length,
          checkIn: event,
          checkOut: null,
          breakStart: null,
          breakMinutes: 0,
          eventIds: [event.eventId],
          exceptions: [],
          invalidOrder: false,
        };
        mutable.push(shift);
        open.push(shift);
      } else if (event.effectiveType === "CHECK_OUT") {
        if (!current) {
          mutable[0].exceptions.push(
            exception(
              "CHECK_OUT_WITHOUT_CHECK_IN",
              "WARNING",
              "تسجيل خروج دون تسجيل دخول سابق",
              [event.eventId],
            ),
          );
          mutable[0].eventIds.push(event.eventId);
          continue;
        }
        if (current.breakStart) {
          current.exceptions.push(
            exception(
              "OPEN_BREAK_AT_CHECKOUT",
              "BLOCKING",
              "تم تسجيل الانصراف قبل إغلاق الاستراحة",
              [current.breakStart.eventId, event.eventId],
            ),
          );
          current.breakStart = null;
        }
        current.checkOut = event;
        current.eventIds.push(event.eventId);
        if (
          new Date(event.effectiveOccurredAt).getTime() <=
          new Date(current.checkIn!.effectiveOccurredAt).getTime()
        ) {
          current.invalidOrder = true;
          current.exceptions.push(
            exception(
              "INVALID_EVENT_ORDER",
              "BLOCKING",
              "وقت الخروج قبل وقت الدخول",
              current.eventIds,
            ),
          );
        }
        open.pop();
      } else if (event.effectiveType === "BREAK_START") {
        if (!current) {
          mutable[0].exceptions.push(
            exception("UNMATCHED_BREAK_START", "INFO", "بداية استراحة دون مناوبة مفتوحة", [event.eventId]),
          );
          continue;
        }
        if (current.breakStart) {
          current.exceptions.push(
            exception(
              "DUPLICATE_BREAK_START",
              "BLOCKING",
              "بداية استراحة جديدة قبل إغلاق الاستراحة السابقة",
              [current.breakStart.eventId, event.eventId],
            ),
          );
          current.eventIds.push(event.eventId);
          continue;
        }
        current.breakStart = event;
        current.eventIds.push(event.eventId);
      } else if (event.effectiveType === "BREAK_END") {
        if (!current || !current.breakStart) {
          mutable[0].exceptions.push(
            exception("UNMATCHED_BREAK_END", "INFO", "نهاية استراحة دون بداية مطابقة", [event.eventId]),
          );
          continue;
        }
        current.breakMinutes += Math.max(
          0,
          minutesBetween(
            current.breakStart.effectiveOccurredAt,
            event.effectiveOccurredAt,
          ),
        );
        current.eventIds.push(event.eventId);
        current.breakStart = null;
      }
    }

    const withCheckIn = mutable.filter((item) => item.checkIn);
    if (!withCheckIn.length) {
      // Keep the scheduled occurrence visible even without events.
      shifts.push(finaliseShift(mutable[0], asOf, policy));
    } else {
      for (const shift of withCheckIn) shifts.push(finaliseShift(shift, asOf, policy));
    }
  }

  const exceptions: AttendanceException[] = unassigned.map((event) =>
    exception(
      "EVENT_OUTSIDE_SCHEDULE",
      "WARNING",
      "حدث خارج أي مناوبة مجدولة",
      [event.eventId],
    ),
  );

  return { shifts, unassigned, exceptions };
}
