import assert from "node:assert/strict";
import { normalizeMainLocationSettings } from "../src/lib/mainLocationSettings";
import type { Settings } from "../src/types";

const staleSettings = {
  qrCode: "HADIR",
  workSiteLat: 36.2223867,
  workSiteLng: 37.1184232,
  radiusMeters: 100,
  workStart: "08:00",
  workEnd: "16:00",
  lateGraceMinutes: 10,
  managerPasswordHash: "",
  locations: [
    {
      id: "main",
      name: "المقر الرئيسي",
      lat: 36.2223301,
      lng: 37.1183666,
      radiusMeters: 50,
    },
  ],
} satisfies Settings;

assert.deepEqual(
  normalizeMainLocationSettings(staleSettings),
  {
    ...staleSettings,
    workSiteLat: 36.2223301,
    workSiteLng: 37.1183666,
    radiusMeters: 50,
  },
);

const withoutMain = {
  ...staleSettings,
  locations: [
    {
      id: "branch",
      name: "الفرع",
      lat: 36.21,
      lng: 37.11,
      radiusMeters: 80,
    },
  ],
} satisfies Settings;
assert.deepEqual(normalizeMainLocationSettings(withoutMain), withoutMain);

const invalidMain = {
  ...staleSettings,
  locations: [
    {
      id: "main",
      name: "المقر الرئيسي",
      lat: 91,
      lng: 37,
      radiusMeters: -1,
    },
  ],
} satisfies Settings;
assert.deepEqual(normalizeMainLocationSettings(invalidMain), invalidMain);

console.log("Frontend main workplace settings normalization verified.");
