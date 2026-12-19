import { test } from "node:test";
import assert from "node:assert/strict";
import { applyMainLocationSettings } from "../../src/main-location-settings";

test("main location coordinates and radius override stale legacy settings", () => {
  const result = applyMainLocationSettings(
    {
      workSiteLat: 36.2223867,
      workSiteLng: 37.1184232,
      radiusMeters: 100,
    },
    [
      {
        id: "branch",
        lat: 36.21,
        lng: 37.11,
        radiusMeters: 100,
      },
      {
        id: "main",
        lat: 36.2223301,
        lng: 37.1183666,
        radiusMeters: 50,
      },
    ],
  );

  assert.deepEqual(result, {
    workSiteLat: 36.2223301,
    workSiteLng: 37.1183666,
    radiusMeters: 50,
  });
});

test("legacy settings remain the fallback when no canonical main location exists", () => {
  const settings = {
    workSiteLat: 24.7136,
    workSiteLng: 46.6753,
    radiusMeters: 100,
  };

  assert.deepEqual(
    applyMainLocationSettings(settings, [
      { id: "branch", lat: 36.21, lng: 37.11, radiusMeters: 80 },
    ]),
    settings,
  );
});

test("invalid main location values do not replace valid legacy fallback values", () => {
  const settings = {
    workSiteLat: 24.7136,
    workSiteLng: 46.6753,
    radiusMeters: 100,
  };

  assert.deepEqual(
    applyMainLocationSettings(settings, [
      { id: "main", lat: 91, lng: 37, radiusMeters: -1 },
    ]),
    settings,
  );
});
