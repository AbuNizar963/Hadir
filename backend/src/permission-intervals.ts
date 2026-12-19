export type ApprovedPermissionInterval = {
  startAt: string;
  endAt: string;
};

export type PermissionShiftAdjustment = {
  coveredMinutes: number;
  excusedWorkedMinutes: number;
  fullyCovered: boolean;
  effectiveStart: Date | null;
  effectiveEnd: Date | null;
};

type Interval = { start: number; end: number };

const emptyAdjustment = (): PermissionShiftAdjustment => ({
  coveredMinutes: 0,
  excusedWorkedMinutes: 0,
  fullyCovered: false,
  effectiveStart: null,
  effectiveEnd: null,
});

/**
 * Calculates the union of approved permission intervals clipped to one shift.
 *
 * Only an interval that reaches a shift boundary adjusts the late/early
 * thresholds. Internal intervals reduce expected time, and are deducted from
 * worked time only when the recorded check-in/out span encloses the complete
 * permission interval. This avoids treating a partial permission as a full-day
 * exemption or deducting time during which the employee was actually present.
 */
export function calculatePermissionShiftAdjustment(
  shiftStart: string | Date | null | undefined,
  shiftEnd: string | Date | null | undefined,
  intervals: readonly ApprovedPermissionInterval[],
  checkInAt?: string | null,
  checkOutAt?: string | null,
): PermissionShiftAdjustment {
  const start = shiftStart instanceof Date
    ? shiftStart.getTime()
    : Date.parse(String(shiftStart || ""));
  const end = shiftEnd instanceof Date
    ? shiftEnd.getTime()
    : Date.parse(String(shiftEnd || ""));

  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return emptyAdjustment();
  }

  const clipped: Interval[] = intervals
    .map((interval) => ({
      start: Date.parse(interval.startAt),
      end: Date.parse(interval.endAt),
    }))
    .filter(
      (interval) =>
        Number.isFinite(interval.start) &&
        Number.isFinite(interval.end) &&
        interval.end > interval.start,
    )
    .map((interval) => ({
      start: Math.max(start, interval.start),
      end: Math.min(end, interval.end),
    }))
    .filter((interval) => interval.end > interval.start)
    .sort((left, right) => left.start - right.start || left.end - right.end);

  if (!clipped.length) {
    return {
      ...emptyAdjustment(),
      effectiveStart: new Date(start),
      effectiveEnd: new Date(end),
    };
  }

  const merged: Interval[] = [];
  for (const interval of clipped) {
    const previous = merged[merged.length - 1];
    if (previous && interval.start <= previous.end) {
      previous.end = Math.max(previous.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }

  const coveredMilliseconds = merged.reduce(
    (total, interval) => total + interval.end - interval.start,
    0,
  );
  const first = merged[0];
  const last = merged[merged.length - 1];
  const fullyCovered =
    merged.length === 1 && first.start <= start && first.end >= end;

  const checkIn = Date.parse(String(checkInAt || ""));
  const checkOut = Date.parse(String(checkOutAt || ""));
  const hasAttendanceWindow =
    Number.isFinite(checkIn) &&
    Number.isFinite(checkOut) &&
    checkOut > checkIn;
  const excusedWorkedMilliseconds = hasAttendanceWindow
    ? merged.reduce((total, interval) => {
        if (
          interval.start > start &&
          interval.end < end &&
          interval.start >= checkIn &&
          interval.end <= checkOut
        ) {
          return total + interval.end - interval.start;
        }
        return total;
      }, 0)
    : 0;

  return {
    coveredMinutes: Math.round(coveredMilliseconds / 60000),
    excusedWorkedMinutes: Math.round(excusedWorkedMilliseconds / 60000),
    fullyCovered,
    effectiveStart: new Date(
      first.start <= start && first.end > start ? first.end : start,
    ),
    effectiveEnd: new Date(
      last.start < end && last.end >= end ? last.start : end,
    ),
  };
}
