import { test } from "node:test";
import { reconstructEmployeeAssignment } from "../../src/professional-attendance-fact-builder";
import assert from "node:assert/strict";
import {
  classifyCheckOutOrigin,
  shouldIncludeReportRow,
  resolveLiveCheckInLocation,
  findMissingFactEmployeeDays,
  findMissingFactRanges,
  shouldUseLiveSnapshotForStaleFactCheck,
  resolvePublicAssignmentFields,
} from "../../src/professional-attendance-report-engine";

test("missing reporting facts are grouped into contiguous date ranges", () => {
  const rows = [
    { attendanceDay: "2026-12-01" },
    { attendanceDay: "2026-12-02" },
    { attendanceDay: "2026-12-05" },
    { attendanceDay: "2026-12-07" },
  ];

  assert.deepEqual(
    findMissingFactRanges("2026-12-01", "2026-12-08", rows),
    [
      { from: "2026-12-03", to: "2026-12-04" },
      { from: "2026-12-06", to: "2026-12-06" },
      { from: "2026-12-08", to: "2026-12-08" },
    ],
  );
});

test("missing reporting fact ranges cross month and year boundaries safely", () => {
  assert.deepEqual(
    findMissingFactRanges(
      "2026-12-30",
      "2027-01-02",
      [{ attendanceDay: "2026-12-30" }],
    ),
    [{ from: "2026-12-31", to: "2027-01-02" }],
  );
});

test("a supplied live snapshot excludes only its current day from fact backfill", () => {
  const rows = [{ attendanceDay: "2026-12-10" }];

  assert.deepEqual(
    findMissingFactRanges("2026-12-09", "2026-12-11", rows, "2026-12-11"),
    [{ from: "2026-12-09", to: "2026-12-09" }],
  );
});

test("partial employee/day fact gaps are detected when the date has other facts", () => {
  const expectedRows = [
    { attendanceDay: "2026-12-09", employeeId: "employee-1" },
    { attendanceDay: "2026-12-09", employeeId: "employee-2" },
    { attendanceDay: "2026-12-10", employeeId: "employee-1" },
  ];
  const factRows = [
    { attendanceDay: "2026-12-09", employeeId: "employee-1" },
    { attendanceDay: "2026-12-10", employeeId: "employee-1" },
  ];

  assert.deepEqual(
    findMissingFactEmployeeDays(expectedRows, factRows),
    ["2026-12-09"],
  );
});

test("employee/day completeness checks ignore only the supplied live day", () => {
  const expectedRows = [
    { attendanceDay: "2026-12-10", employeeId: "employee-1" },
    { attendanceDay: "2026-12-11", employeeId: "employee-1" },
  ];

  assert.deepEqual(
    findMissingFactEmployeeDays(expectedRows, [], "2026-12-11"),
    ["2026-12-10"],
  );
});

test("partial fact gaps force a rebuild even when the date has other facts", () => {
  assert.deepEqual(
    findMissingFactRanges(
      "2026-12-09",
      "2026-12-10",
      [{ attendanceDay: "2026-12-09" }, { attendanceDay: "2026-12-10" }],
      undefined,
      ["2026-12-09"],
    ),
    [{ from: "2026-12-09", to: "2026-12-09" }],
  );
});

test("checkout origin distinguishes a real checkout event from a derived time", () => {
  assert.equal(
    classifyCheckOutOrigin("2026-12-11T16:00:00.000Z", [
      { type: "check-in" },
      { type: "check-out" },
    ]),
    "ACTUAL",
  );
  assert.equal(
    classifyCheckOutOrigin("2026-12-11T16:00:00.000Z", [
      { type: "check-in" },
    ]),
    "SCHEDULED_OR_DERIVED",
  );
  assert.equal(classifyCheckOutOrigin(null, [{ type: "check-out" }]), null);
});

test("historical rotation facts are filtered by their recorded schedule interval, not today's employee schedule", () => {
  const fact = {
    attendanceDay: "2026-03-04",
    status: "PRESENT",
    scheduledStart: "2026-03-01T06:00:00.000Z",
    scheduledEnd: "2026-03-07T06:00:00.000Z",
    scheduleType: "ROTATION",
    timezone: "UTC",
  };
  const changedCurrentSchedule = {
    scheduleType: "ROTATION",
    workStartTime: "20:00",
    workDaysJson: "[]",
    workEndTime: null,
    rotationStartDate: "2026-03-20",
    rotationDaysOn: 2,
    rotationDaysOff: 5,
  };
  assert.equal(
    shouldIncludeReportRow(
      fact,
      changedCurrentSchedule,
      true,
      "UTC",
      new Date("2026-03-08T00:00:00.000Z"),
    ),
    true,
  );
  assert.equal(
    shouldIncludeReportRow(
      { ...fact, attendanceDay: "2026-03-08" },
      changedCurrentSchedule,
      true,
      "UTC",
      new Date("2026-03-09T00:00:00.000Z"),
    ),
    false,
  );
});

test("historical rotation visibility uses the timezone stored with the fact", () => {
  const fact = {
    attendanceDay: "2026-03-01",
    status: "PRESENT",
    scheduledStart: "2026-03-01T22:30:00.000Z",
    scheduledEnd: "2026-03-02T01:30:00.000Z",
    scheduleType: "ROTATION",
    timezone: "Asia/Damascus",
  };
  assert.equal(
    shouldIncludeReportRow(
      fact,
      undefined,
      true,
      "UTC",
      new Date("2026-03-03T00:00:00.000Z"),
    ),
    false,
  );
});

test("live rotation reports use the actual prior-day check-in location", () => {
  const result = resolveLiveCheckInLocation(
    [
      {
        type: "check-in",
        timestamp: "2026-12-17T20:00:00.000Z",
        locationId: "site-night-shift",
      },
      {
        type: "check-out",
        timestamp: "2026-12-18T06:00:00.000Z",
        locationId: "site-night-shift",
      },
    ],
    "2026-12-17T20:00:00.000Z",
    "PRESENT",
    Date.parse("2026-12-19T00:00:00.000Z"),
  );

  assert.equal(result.locationId, "site-night-shift");
  assert.equal(
    result.checkInEvent?.timestamp,
    "2026-12-17T20:00:00.000Z",
  );
});

test("live reports fall back to the latest check-in before day end when no target is supplied", () => {
  const result = resolveLiveCheckInLocation(
    [
      {
        type: "check-in",
        timestamp: "2026-12-17T08:00:00.000Z",
        locationId: "site-old",
      },
      {
        type: "check-in",
        timestamp: "2026-12-18T09:00:00.000Z",
        locationId: "site-current",
      },
    ],
    null,
    "PRESENT",
    Date.parse("2026-12-19T00:00:00.000Z"),
  );

  assert.equal(result.locationId, "site-current");
});

test("live current-day reports bypass stale fact rebuild checks only for that day", () => {
  assert.equal(
    shouldUseLiveSnapshotForStaleFactCheck(
      "2026-12-14",
      "2026-12-14",
      "2026-12-14",
      true,
    ),
    true,
  );
  assert.equal(
    shouldUseLiveSnapshotForStaleFactCheck(
      "2026-12-13",
      "2026-12-14",
      "2026-12-14",
      true,
    ),
    false,
  );
  assert.equal(
    shouldUseLiveSnapshotForStaleFactCheck(
      "2026-12-14",
      "2026-12-14",
      "2026-12-14",
      false,
    ),
    false,
  );
});

test("historical assignments reverse multiple location and specialty transfers from a hire baseline", () => {
  const current = {
    locationId: "site-c",
    locationName: "الموقع ج",
    specialties: ["جراحة"],
  };
  const events = [
    {
      eventType: "TRANSFER",
      effectiveDate: "2026-03-01",
      createdAt: "2026-03-01T08:00:00.000Z",
      dataJson: JSON.stringify({
        transferChanges: {
          location_id: { from: "site-b", to: "site-c" },
          specialties_json: {
            from: JSON.stringify(["طوارئ"]),
            to: JSON.stringify(["جراحة"]),
          },
        },
        locationNames: { from: "الموقع ب", to: "الموقع ج" },
      }),
    },
    {
      eventType: "TRANSFER",
      effectiveDate: "2026-02-01",
      createdAt: "2026-02-01T08:00:00.000Z",
      dataJson: JSON.stringify({
        transferChanges: {
          location_id: { from: "site-a", to: "site-b" },
          specialties_json: {
            from: JSON.stringify(["تمريض"]),
            to: JSON.stringify(["طوارئ"]),
          },
        },
        locationNames: { from: "الموقع أ", to: "الموقع ب" },
      }),
    },
    {
      eventType: "HIRE",
      effectiveDate: "2026-01-01",
      createdAt: "2026-01-01T08:00:00.000Z",
      dataJson: JSON.stringify({
        assignment: {
          locationId: "site-a",
          locationName: "الموقع أ",
          specialties: ["تمريض"],
        },
      }),
    },
  ];

  const january = reconstructEmployeeAssignment(
    current,
    events,
    "2026-01-15",
    "2026-03-15",
  );
  assert.equal(january.locationId, "site-a");
  assert.equal(january.locationName, "الموقع أ");
  assert.deepEqual(january.specialties, ["تمريض"]);
  assert.equal(january.locationHistoryQuality, "lifecycle-reconstructed");
  assert.equal(january.specialtyHistoryQuality, "lifecycle-reconstructed");

  const february = reconstructEmployeeAssignment(
    current,
    events,
    "2026-02-15",
    "2026-03-15",
  );
  assert.equal(february.locationId, "site-b");
  assert.equal(february.locationName, "الموقع ب");
  assert.deepEqual(february.specialties, ["طوارئ"]);

  const march = reconstructEmployeeAssignment(
    current,
    events,
    "2026-03-15",
    "2026-03-15",
  );
  assert.equal(march.locationId, "site-c");
  assert.equal(march.locationName, "الموقع ج");
  assert.deepEqual(march.specialties, ["جراحة"]);
  assert.equal(march.historyQuality, "current-day");
});

test("rollout assignment baselines establish history only from their effective date", () => {
  const current = {
    locationId: "site-current",
    locationName: "الموقع الحالي",
    specialties: ["طوارئ"],
  };
  const events = [
    {
      eventType: "TRANSFER",
      effectiveDate: "2026-03-15",
      createdAt: "2026-03-15T08:00:00.000Z",
      dataJson: JSON.stringify({
        source: "assignment-history-baseline",
        assignmentBaseline: {
          locationId: "site-current",
          locationName: "الموقع الحالي",
          specialties: ["طوارئ"],
        },
      }),
    },
  ];

  const beforeBaseline = reconstructEmployeeAssignment(
    current,
    events,
    "2026-03-14",
    "2026-03-18",
  );
  assert.equal(beforeBaseline.locationHistoryQuality, "unverified");
  assert.equal(beforeBaseline.specialtyHistoryQuality, "unverified");
  assert.equal(beforeBaseline.locationId, null);
  assert.deepEqual(beforeBaseline.specialties, []);

  const afterBaseline = reconstructEmployeeAssignment(
    current,
    events,
    "2026-03-16",
    "2026-03-18",
  );
  assert.equal(
    afterBaseline.locationHistoryQuality,
    "lifecycle-reconstructed",
  );
  assert.equal(
    afterBaseline.specialtyHistoryQuality,
    "lifecycle-reconstructed",
  );
  assert.equal(afterBaseline.locationId, "site-current");
  assert.equal(afterBaseline.locationName, "الموقع الحالي");
  assert.deepEqual(afterBaseline.specialties, ["طوارئ"]);
});

test("assignment history stays unverified before its baseline and when location names cannot be reconstructed", () => {
  const current = {
    locationId: "site-new",
    locationName: "الموقع الجديد",
    specialties: ["طوارئ"],
  };
  const events = [
    {
      eventType: "TRANSFER",
      effectiveDate: "2026-02-01",
      createdAt: "2026-02-01T08:00:00.000Z",
      dataJson: JSON.stringify({
        transferChanges: {
          location_id: { from: "site-old", to: "site-new" },
          specialties_json: {
            from: JSON.stringify(["تمريض"]),
            to: JSON.stringify(["طوارئ"]),
          },
        },
      }),
    },
    {
      eventType: "HIRE",
      effectiveDate: "2026-01-01",
      createdAt: "2026-01-01T08:00:00.000Z",
      dataJson: JSON.stringify({
        assignment: {
          locationId: "site-old",
          locationName: "الموقع القديم",
          specialties: ["تمريض"],
        },
      }),
    },
  ];

  const beforeBaseline = reconstructEmployeeAssignment(
    current,
    events,
    "2025-12-31",
    "2026-03-15",
  );
  assert.equal(beforeBaseline.locationHistoryQuality, "unverified");
  assert.equal(beforeBaseline.specialtyHistoryQuality, "unverified");
  assert.equal(beforeBaseline.locationId, null);
  assert.deepEqual(beforeBaseline.specialties, []);

  const missingNameEvidence = reconstructEmployeeAssignment(
    current,
    events,
    "2026-01-15",
    "2026-03-15",
  );
  assert.equal(missingNameEvidence.locationHistoryQuality, "unverified");
  assert.equal(missingNameEvidence.locationId, null);
  assert.equal(missingNameEvidence.specialtyHistoryQuality, "lifecycle-reconstructed");
  assert.deepEqual(missingNameEvidence.specialties, ["تمريض"]);

  const malformedSpecialtyEvidence = reconstructEmployeeAssignment(
    current,
    [
      {
        eventType: "TRANSFER",
        effectiveDate: "2026-02-01",
        createdAt: "2026-02-01T08:00:00.000Z",
        dataJson: JSON.stringify({
          transferChanges: {
            location_id: { from: "site-old", to: "site-new" },
            specialties_json: {
              from: "not-valid-json",
              to: JSON.stringify(["طوارئ"]),
            },
          },
          locationNames: {
            from: "الموقع القديم",
            to: "الموقع الجديد",
          },
        }),
      },
      events[1],
    ],
    "2026-01-15",
    "2026-03-15",
  );
  assert.equal(
    malformedSpecialtyEvidence.locationHistoryQuality,
    "lifecycle-reconstructed",
  );
  assert.equal(
    malformedSpecialtyEvidence.specialtyHistoryQuality,
    "unverified",
  );
  assert.deepEqual(malformedSpecialtyEvidence.specialties, []);
});



test("public report rows preserve verified live assignment fields without a stored snapshot", () => {
  const result = resolvePublicAssignmentFields({
    scheduleSnapshotJson: "{}",
    locationId: "site-current",
    locationName: "الموقع الحالي",
    specialties: ["طوارئ"],
    assignmentHistoryQuality: "current-day",
    locationHistoryQuality: "current-day",
    specialtyHistoryQuality: "current-day",
  });

  assert.equal(result.locationId, "site-current");
  assert.equal(result.locationName, "الموقع الحالي");
  assert.deepEqual(result.specialties, ["طوارئ"]);
  assert.equal(result.locationHistoryQuality, "current-day");
});

test("public report rows never leak current assignment into an unverified historical day", () => {
  const result = resolvePublicAssignmentFields({
    scheduleSnapshotJson: "{}",
    locationId: "site-current",
    locationName: "الموقع الحالي",
    specialties: ["طوارئ"],
    assignmentHistoryQuality: "unverified",
    locationHistoryQuality: "unverified",
    specialtyHistoryQuality: "unverified",
  });

  assert.equal(result.locationId, null);
  assert.equal(result.locationName, null);
  assert.deepEqual(result.specialties, []);
  assert.equal(result.locationHistoryQuality, "unverified");
});

test("verified historical assignment snapshots remain authoritative over fact-row fallbacks", () => {
  const result = resolvePublicAssignmentFields({
    scheduleSnapshotJson: JSON.stringify({
      assignment: {
        locationId: "site-historical",
        locationName: "الموقع التاريخي",
        specialties: ["تمريض"],
        locationHistoryQuality: "lifecycle-reconstructed",
        specialtyHistoryQuality: "lifecycle-reconstructed",
      },
    }),
    locationId: "site-current",
    locationName: "الموقع الحالي",
    specialties: ["طوارئ"],
    assignmentHistoryQuality: "lifecycle-reconstructed",
  });

  assert.equal(result.locationId, "site-historical");
  assert.equal(result.locationName, "الموقع التاريخي");
  assert.deepEqual(result.specialties, ["تمريض"]);
});

test("public report rows preserve independently verified location history without leaking unverified specialties", () => {
  const result = resolvePublicAssignmentFields({
    scheduleSnapshotJson: "{}",
    locationId: "site-historical",
    locationName: "الموقع التاريخي",
    specialties: ["طوارئ"],
    assignmentHistoryQuality: "unverified",
    locationHistoryQuality: "lifecycle-reconstructed",
    specialtyHistoryQuality: "unverified",
  });

  assert.equal(result.locationId, "site-historical");
  assert.equal(result.locationName, "الموقع التاريخي");
  assert.equal(result.locationHistoryQuality, "lifecycle-reconstructed");
  assert.deepEqual(result.specialties, []);
  assert.equal(result.specialtyHistoryQuality, "unverified");
});


test("historical job roles reverse transfers and remain unverified before their baseline", () => {
  const current = {
    locationId: "site-current",
    locationName: "الموقع الحالي",
    specialties: ["توزيع"],
    jobRole: "موزع",
  };
  const events = [
    {
      eventType: "TRANSFER",
      effectiveDate: "2026-10-01",
      createdAt: "2026-10-01T08:00:00.000Z",
      dataJson: JSON.stringify({
        transferChanges: {
          job_role: { from: "سائق", to: "موزع" },
        },
      }),
    },
    {
      eventType: "TRANSFER",
      effectiveDate: "2026-01-01",
      createdAt: "2026-01-01T08:00:00.000Z",
      dataJson: JSON.stringify({
        source: "assignment-history-baseline",
        assignmentBaseline: { jobRole: "سائق" },
      }),
    },
  ];

  const september = reconstructEmployeeAssignment(
    current,
    events,
    "2026-09-30",
    "2026-12-20",
  );
  assert.equal(september.jobRole, "سائق");
  assert.equal(september.jobRoleHistoryQuality, "lifecycle-reconstructed");

  const october = reconstructEmployeeAssignment(
    current,
    events,
    "2026-10-15",
    "2026-12-20",
  );
  assert.equal(october.jobRole, "موزع");
  assert.equal(october.jobRoleHistoryQuality, "lifecycle-reconstructed");

  const beforeBaseline = reconstructEmployeeAssignment(
    current,
    events,
    "2025-12-31",
    "2026-12-20",
  );
  assert.equal(beforeBaseline.jobRole, null);
  assert.equal(beforeBaseline.jobRoleHistoryQuality, "unverified");
});


test("historical organization branch and department names reverse from immutable transfer snapshots", () => {
  const current = {
    locationId: null,
    locationName: null,
    specialties: [],
    jobRole: "موزع",
    organizationId: "org-b",
    organizationName: "المؤسسة ب",
    branchId: "branch-b",
    branchName: "الفرع ب",
    departmentId: "dept-b",
    departmentName: "القسم ب",
  };
  const events = [
    {
      eventType: "TRANSFER",
      effectiveDate: "2026-10-01",
      createdAt: "2026-10-01T08:00:00.000Z",
      dataJson: JSON.stringify({
        transferChanges: {
          organization_id: { from: "org-a", to: "org-b" },
          branch_id: { from: "branch-a", to: "branch-b" },
          department_id: { from: "dept-a", to: "dept-b" },
        },
        organizationalScopeNames: {
          organization: { from: "المؤسسة أ", to: "المؤسسة ب" },
          branch: { from: "الفرع أ", to: "الفرع ب" },
          department: { from: "القسم أ", to: "القسم ب" },
        },
      }),
    },
    {
      eventType: "TRANSFER",
      effectiveDate: "2026-01-01",
      createdAt: "2026-01-01T08:00:00.000Z",
      dataJson: JSON.stringify({
        source: "assignment-history-baseline",
        assignmentBaseline: {
          organizationId: "org-a",
          organizationName: "المؤسسة أ",
          branchId: "branch-a",
          branchName: "الفرع أ",
          departmentId: "dept-a",
          departmentName: "القسم أ",
        },
      }),
    },
  ];

  const september = reconstructEmployeeAssignment(
    current,
    events,
    "2026-09-30",
    "2026-12-20",
  );
  assert.equal(september.organizationId, "org-a");
  assert.equal(september.organizationName, "المؤسسة أ");
  assert.equal(september.branchId, "branch-a");
  assert.equal(september.branchName, "الفرع أ");
  assert.equal(september.departmentId, "dept-a");
  assert.equal(september.departmentName, "القسم أ");
  assert.equal(september.organizationHistoryQuality, "lifecycle-reconstructed");
  assert.equal(september.branchHistoryQuality, "lifecycle-reconstructed");
  assert.equal(september.departmentHistoryQuality, "lifecycle-reconstructed");

  const october = reconstructEmployeeAssignment(
    current,
    events,
    "2026-10-15",
    "2026-12-20",
  );
  assert.equal(october.organizationName, "المؤسسة ب");
  assert.equal(october.branchName, "الفرع ب");
  assert.equal(october.departmentName, "القسم ب");

  const beforeBaseline = reconstructEmployeeAssignment(
    current,
    events,
    "2025-12-31",
    "2026-12-20",
  );
  assert.equal(beforeBaseline.organizationId, null);
  assert.equal(beforeBaseline.organizationName, null);
  assert.equal(beforeBaseline.organizationHistoryQuality, "unverified");
  assert.equal(beforeBaseline.branchHistoryQuality, "unverified");
  assert.equal(beforeBaseline.departmentHistoryQuality, "unverified");
});


test("organizational scope history stays unverified when a transfer lacks name snapshots", () => {
  const result = reconstructEmployeeAssignment(
    {
      locationId: null,
      locationName: null,
      specialties: [],
      organizationId: "org-new",
      organizationName: "المؤسسة الجديدة",
      branchId: null,
      branchName: null,
      departmentId: null,
      departmentName: null,
    },
    [
      {
        eventType: "TRANSFER",
        effectiveDate: "2026-10-01",
        dataJson: JSON.stringify({
          transferChanges: {
            organization_id: { from: "org-old", to: "org-new" },
          },
        }),
      },
      {
        eventType: "TRANSFER",
        effectiveDate: "2026-01-01",
        dataJson: JSON.stringify({
          assignmentBaseline: {
            organizationId: "org-old",
            organizationName: "المؤسسة القديمة",
          },
        }),
      },
    ],
    "2026-10-15",
    "2026-12-20",
  );
  assert.equal(result.organizationId, null);
  assert.equal(result.organizationName, null);
  assert.equal(result.organizationHistoryQuality, "unverified");
});
