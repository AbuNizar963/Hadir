/**
 * Corrections are append-only. A raw event is never updated in place: a VOID or
 * AMEND record references it, carries the actor, the reason and the timestamp,
 * and the effective event is derived from the full correction history.
 */
import type {
  EffectiveTimeEvent,
  EventCorrection,
  RawTimeEvent,
} from "./types";

export function applyCorrections(
  events: RawTimeEvent[],
  corrections: EventCorrection[],
): EffectiveTimeEvent[] {
  const byEvent = new Map<string, EventCorrection[]>();
  for (const correction of [...corrections].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const list = byEvent.get(correction.eventId) || [];
    list.push(correction);
    byEvent.set(correction.eventId, list);
  }
  return events.map((event) => {
    const history = byEvent.get(event.eventId) || [];
    let effectiveOccurredAt = event.occurredAt;
    let effectiveType = event.type;
    let voided = false;
    let amended = false;
    for (const correction of history) {
      if (correction.action === "VOID") voided = true;
      if (correction.action === "AMEND") {
        amended = true;
        if (correction.replacement?.occurredAt) effectiveOccurredAt = correction.replacement.occurredAt;
        if (correction.replacement?.type) effectiveType = correction.replacement.type;
      }
    }
    return {
      ...event,
      voided,
      amended,
      effectiveOccurredAt,
      effectiveType,
      corrections: history,
    };
  });
}

export function activeEvents(events: EffectiveTimeEvent[]): EffectiveTimeEvent[] {
  return events.filter((event) => !event.voided);
}
