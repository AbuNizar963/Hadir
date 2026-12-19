import type { Settings } from "@/types";

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Older Worker versions may return stale legacy geofence settings alongside
 * the authoritative locations list. Normalize at the API client boundary so
 * every frontend consumer uses the actual main-location record.
 */
export function normalizeMainLocationSettings(settings: Settings): Settings {
  const main = settings.locations?.find(
    (location) => String(location.id) === "main",
  );
  if (!main) return settings;

  const lat = finiteNumber(main.lat);
  const lng = finiteNumber(main.lng);
  const radiusMeters = finiteNumber(main.radiusMeters);
  const next = { ...settings };

  if (
    lat !== null &&
    lat >= -90 &&
    lat <= 90 &&
    lng !== null &&
    lng >= -180 &&
    lng <= 180
  ) {
    next.workSiteLat = lat;
    next.workSiteLng = lng;
  }
  if (radiusMeters !== null && radiusMeters > 0) {
    next.radiusMeters = radiusMeters;
  }
  return next;
}
