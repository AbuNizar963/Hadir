export type MainLocationSettings = Record<string, unknown> & {
  workSiteLat?: unknown;
  workSiteLng?: unknown;
  radiusMeters?: unknown;
};

export type MainLocationRow = {
  id: string;
  lat: unknown;
  lng: unknown;
  radiusMeters: unknown;
};

/**
 * The locations table is authoritative for the main workplace's geofence.
 * Legacy settings keys remain as compatibility fields, but must not override
 * the canonical main-location row when it exists.
 */
export function applyMainLocationSettings<T extends MainLocationSettings>(
  settings: T,
  locations: MainLocationRow[],
): T {
  const main = locations.find((location) => String(location.id) === "main");
  if (!main) return { ...settings };

  const lat = Number(main.lat);
  const lng = Number(main.lng);
  const radiusMeters = Number(main.radiusMeters);
  const next = { ...settings };

  if (
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    Number.isFinite(lng) &&
    lng >= -180 &&
    lng <= 180
  ) {
    next.workSiteLat = lat;
    next.workSiteLng = lng;
  }
  if (Number.isFinite(radiusMeters) && radiusMeters > 0) {
    next.radiusMeters = radiusMeters;
  }
  return next;
}
