import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { reconstructEmployeeAssignment } from "../../src/professional-attendance-fact-builder";

const dateKeyArbitrary = fc
  .date({
    min: new Date("2000-01-01T00:00:00.000Z"),
    max: new Date("2035-12-31T00:00:00.000Z"),
  })
  .map((value) => value.toISOString().slice(0, 10));

const assignmentArbitrary: fc.Arbitrary<
  Parameters<typeof reconstructEmployeeAssignment>[0]
> = fc.record({
  locationId: fc.option(fc.string({ maxLength: 48 }), { nil: null }),
  locationName: fc.option(fc.string({ maxLength: 96 }), { nil: null }),
  specialties: fc.array(fc.string({ maxLength: 48 }), { maxLength: 12 }),
});

const eventPayloadArbitrary = fc.oneof(
  fc.string({ maxLength: 256 }),
  fc.constantFrom(
    "null",
    "[]",
    "true",
    "{}",
    '{"__proto__":{"polluted":true}}',
    JSON.stringify({
      assignment: {
        locationId: "site-a",
        locationName: "Site A",
        specialties: ["general"],
      },
    }),
    JSON.stringify({
      assignmentBaseline: {
        locationId: "site-old",
        locationName: "Old site",
        specialties: ["old-specialty"],
      },
      transferChanges: {
        location_id: { from: "site-old", to: "site-new" },
        specialties_json: {
          from: ["old-specialty"],
          to: ["new-specialty"],
        },
      },
      locationNames: { from: "Old site", to: "New site" },
    }),
    JSON.stringify({
      transferChanges: {
        location_id: { from: null, to: "site-new" },
        specialties_json: { from: "[]", to: '["new-specialty"]' },
      },
    }),
  ),
);

const eventArbitrary: fc.Arbitrary<
  Parameters<typeof reconstructEmployeeAssignment>[1][number]
> = fc.record({
  eventType: fc.string({ maxLength: 20 }),
  effectiveDate: fc.oneof(dateKeyArbitrary, fc.string({ maxLength: 32 })),
  dataJson: eventPayloadArbitrary,
  createdAt: fc.string({ maxLength: 40 }),
});

test("employee assignment reconstruction withstands generated lifecycle inputs", () => {
  fc.assert(
    fc.property(
      assignmentArbitrary,
      fc.array(eventArbitrary, { maxLength: 40 }),
      dateKeyArbitrary,
      dateKeyArbitrary,
      (current, events, day, currentDay) => {
        const originalInputs = JSON.stringify({ current, events });

        const first = reconstructEmployeeAssignment(
          current,
          events,
          day,
          currentDay,
        );
        const repeated = reconstructEmployeeAssignment(
          current,
          events,
          day,
          currentDay,
        );

        assert.deepEqual(first, repeated);
        assert.equal(JSON.stringify({ current, events }), originalInputs);

        assert.ok(
          ["current-day", "lifecycle-reconstructed", "unverified"].includes(
            first.historyQuality,
          ),
        );
        assert.ok(
          ["current-day", "lifecycle-reconstructed", "unverified"].includes(
            first.locationHistoryQuality,
          ),
        );
        assert.ok(
          ["current-day", "lifecycle-reconstructed", "unverified"].includes(
            first.specialtyHistoryQuality,
          ),
        );

        if (first.locationHistoryQuality === "unverified") {
          assert.equal(first.locationId, null);
          assert.equal(first.locationName, null);
        } else {
          assert.ok(
            first.locationId === null || typeof first.locationId === "string",
          );
          assert.ok(
            first.locationName === null ||
              typeof first.locationName === "string",
          );
        }

        if (first.specialtyHistoryQuality === "unverified") {
          assert.deepEqual(first.specialties, []);
        } else {
          assert.ok(Array.isArray(first.specialties));
          assert.ok(first.specialties.every((value) => typeof value === "string"));
        }

        const expectedOverallQuality =
          first.locationHistoryQuality === "current-day" &&
          first.specialtyHistoryQuality === "current-day"
            ? "current-day"
            : first.locationHistoryQuality === "lifecycle-reconstructed" &&
                first.specialtyHistoryQuality === "lifecycle-reconstructed"
              ? "lifecycle-reconstructed"
              : "unverified";

        assert.equal(first.historyQuality, expectedOverallQuality);
      },
    ),
    {
      numRuns: 500,
      seed: 20261218,
      endOnFailure: true,
    },
  );
});
