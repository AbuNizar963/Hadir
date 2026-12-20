import { handleDailyStatus } from "./daily-status-api";
import { localDateTime } from "./attendance-period";
import { combineEvaluations, inputsHash } from "./enterprise/evaluation";
import { dayKey } from "./enterprise/time";
import { evaluateEmployees } from "./enterprise/service";
import { validateSchedule } from "./enterprise/schedules";
import type { EffectiveTimeEvent, WorkSchedule } from "./enterprise/types";
import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "./system-timezone";

/**
 * Materializes the authoritative attendance facts used by reporting.
 * Raw attendance events are never modified by this module.
 */

type Env = { DB: D1Database; APP_TIMEZONE?: string };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const PROFESSIONAL_FACT_CALCULATION_VERSION =
  "central-engine-timezone-v13-enterprise-split-facts";
const dayNumber = (day: string) =>
  Date.UTC(
    Number(day.slice(0, 4)),
    Number(day.slice(5, 7)) - 1,
    Number(day.slice(8, 10)),
  ) / 86_400_000;
const addDays = (day: string, n: number) =>
  new Date((dayNumber(day) + n) * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) =>
  Math.round(dayNumber(to) - dayNumber(from)) + 1;
const json = (value: unknown) => JSON.stringify(value ?? []);
function localMidnightUtc(day: string, timeZone = DEFAULT_SYSTEM_TIME_ZONE) {
  return localDateTime(day, "00:00", timeZone);
}
type EffectiveSplitAssignment = {
  id: string;
  employeeId: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  policyVersion: string;
  createdAt: string;
  createdBy: string;
  reason: string;
  schedule: WorkSchedule;
};

function parseEffectiveSplitAssignment(row: any): EffectiveSplitAssignment | null {
  let schedule: unknown;
  try {
    schedule = JSON.parse(String(row.scheduleJson || ""));
  } catch {
    return null;
  }
  if (!isRecord(schedule) || !Array.isArray(schedule.segments) || (schedule.segments.length < 2 && schedule.kind !== "SPLIT")) {
    return null;
  }
  const issues = validateSchedule(schedule as WorkSchedule);
  if (issues.some((issue) => issue.severity === "ERROR")) return null;
  return {
    id: String(row.id),
    employeeId: String(row.employeeId),
    effectiveFrom: String(row.effectiveFrom),
    effectiveTo: row.effectiveTo == null ? null : String(row.effectiveTo),
    policyVersion: String(row.policyVersion || ""),
    createdAt: String(row.createdAt || ""),
    createdBy: String(row.createdBy || ""),
    reason: String(row.reason || ""),
    schedule: schedule as WorkSchedule,
  };
}

function intervalMinutesByKind(
  intervals: Array<{ startAt: string; endAt: string; kind: string }>,
  evaluations: Array<{ evaluation: any }>,
  kind: string,
): number {
  const ranges: Array<{ start: number; end: number }> = [];
  for (const item of evaluations) {
    const shiftStart = Date.parse(String(item.evaluation.scheduledStart || ""));
    const shiftEnd = Date.parse(String(item.evaluation.scheduledEnd || ""));
    if (!Number.isFinite(shiftStart) || !Number.isFinite(shiftEnd) || shiftEnd <= shiftStart) continue;
    for (const interval of intervals) {
      if (interval.kind !== kind) continue;
      const start = Math.max(shiftStart, Date.parse(interval.startAt));
      const end = Math.min(shiftEnd, Date.parse(interval.endAt));
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        ranges.push({ start, end });
      }
    }
  }
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const range of ranges) {
    const previous = merged[merged.length - 1];
    if (previous && range.start <= previous.end) {
      previous.end = Math.max(previous.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }
  return merged.reduce(
    (total, range) => total + Math.round((range.end - range.start) / 60_000),
    0,
  );
}

function factStatusFromEnterprise(status: string): string {
  if (status === "OPEN_SHIFT") return "PRESENT";
  if (status === "HOLIDAY" || status === "REST") return "REST";
  return ["PRESENT", "LATE", "ABSENT", "LEAVE", "NOT_STARTED", "INVALID"].includes(status)
    ? status
    : "INVALID";
}

function localDayNow(
  timeZone = DEFAULT_SYSTEM_TIME_ZONE,
  at: Date = new Date(),
) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function employeeCreatedDay(value: unknown, timeZone = DEFAULT_SYSTEM_TIME_ZONE) {
  const timestamp = Date.parse(String(value || ""));
  if (!Number.isFinite(timestamp)) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(timestamp));
}
type AssignmentHistoryQuality =
  | "current-day"
  | "lifecycle-reconstructed"
  | "unverified";

type EmployeeAssignmentState = {
  locationId: string | null;
  locationName: string | null;
  specialties: string[];
  jobRole?: string | null;
  organizationId?: string | null;
  organizationName?: string | null;
  branchId?: string | null;
  branchName?: string | null;
  departmentId?: string | null;
  departmentName?: string | null;
};

type EmployeeAssignmentEvent = {
  eventType: string;
  effectiveDate: string;
  dataJson: string;
  createdAt?: string;
};

type EmployeeAssignmentSnapshot = EmployeeAssignmentState & {
  historyQuality: AssignmentHistoryQuality;
  locationHistoryQuality: AssignmentHistoryQuality;
  specialtyHistoryQuality: AssignmentHistoryQuality;
  jobRole: string | null;
  jobRoleHistoryQuality: AssignmentHistoryQuality;
  organizationId: string | null;
  organizationName: string | null;
  organizationHistoryQuality: AssignmentHistoryQuality;
  branchId: string | null;
  branchName: string | null;
  branchHistoryQuality: AssignmentHistoryQuality;
  departmentId: string | null;
  departmentName: string | null;
  departmentHistoryQuality: AssignmentHistoryQuality;
};

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function earlierDate(current: string | null, candidate: string): string {
  return !current || candidate < current ? candidate : current;
}

function reconstructOrganizationalScope(
  current: EmployeeAssignmentState,
  events: EmployeeAssignmentEvent[],
  day: string,
  currentDay: string,
) {
  const dimensions = [
    { key: "organization" as const, changeKey: "organization_id", idKey: "organizationId", nameKey: "organizationName" },
    { key: "branch" as const, changeKey: "branch_id", idKey: "branchId", nameKey: "branchName" },
    { key: "department" as const, changeKey: "department_id", idKey: "departmentId", nameKey: "departmentName" },
  ];
  const result = {} as Pick<
    EmployeeAssignmentSnapshot,
    | "organizationId" | "organizationName" | "organizationHistoryQuality"
    | "branchId" | "branchName" | "branchHistoryQuality"
    | "departmentId" | "departmentName" | "departmentHistoryQuality"
  >;
  const ordered = [...events].sort(
    (a, b) => String(b.effectiveDate).localeCompare(String(a.effectiveDate)) ||
      String(b.createdAt || "").localeCompare(String(a.createdAt || "")),
  );
  for (const dimension of dimensions) {
    let id = current[dimension.idKey] ?? null;
    let name = current[dimension.nameKey] ?? null;
    let baselineDay: string | null = null;
    let complete = true;
    let completeNames = true;
    for (const event of ordered) {
      const effectiveDate = String(event.effectiveDate || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) continue;
      const eventType = String(event.eventType || "").toUpperCase();
      if (eventType !== "HIRE" && eventType !== "TRANSFER") continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(event.dataJson || "{}"));
      } catch {
        if (eventType === "TRANSFER") complete = false;
        continue;
      }
      if (!isRecord(parsed)) {
        if (eventType === "TRANSFER") complete = false;
        continue;
      }
      const baseline = eventType === "HIRE"
        ? (isRecord(parsed.assignment) ? parsed.assignment : null)
        : (isRecord(parsed.assignmentBaseline) ? parsed.assignmentBaseline : null);
      if (baseline && Object.prototype.hasOwnProperty.call(baseline, dimension.idKey)) {
        baselineDay = earlierDate(baselineDay, effectiveDate);
        if (baseline[dimension.idKey] != null &&
            (!Object.prototype.hasOwnProperty.call(baseline, dimension.nameKey) || baseline[dimension.nameKey] == null)) {
          completeNames = false;
        }
      }
      if (eventType !== "TRANSFER" || !isRecord(parsed.transferChanges) ||
          !Object.prototype.hasOwnProperty.call(parsed.transferChanges, dimension.changeKey)) continue;
      baselineDay = earlierDate(baselineDay, effectiveDate);
      const change = isRecord(parsed.transferChanges[dimension.changeKey])
        ? parsed.transferChanges[dimension.changeKey] : null;
      if (!change || !Object.prototype.hasOwnProperty.call(change, "from") ||
          !Object.prototype.hasOwnProperty.call(change, "to")) {
        complete = false;
        continue;
      }
      const names = isRecord(parsed.organizationalScopeNames) &&
        isRecord(parsed.organizationalScopeNames[dimension.key])
        ? parsed.organizationalScopeNames[dimension.key] : null;
      const priorName = names && Object.prototype.hasOwnProperty.call(names, "from")
        ? names.from : null;
      const nextName = names && Object.prototype.hasOwnProperty.call(names, "to")
        ? names.to : null;
      if ((change.from != null && priorName == null) ||
          (change.to != null && nextName == null)) completeNames = false;
      if (effectiveDate <= day) continue;
      id = change.from == null ? null : String(change.from);
      name = priorName == null ? null : String(priorName);
    }
    const quality: AssignmentHistoryQuality = day === currentDay
      ? "current-day"
      : baselineDay && day >= baselineDay && complete && completeNames
        ? "lifecycle-reconstructed" : "unverified";
    const verifiedId = quality === "unverified" ? null : id;
    const verifiedName = quality === "unverified" ? null : name;
    if (dimension.key === "organization") {
      result.organizationId = verifiedId;
      result.organizationName = verifiedName;
      result.organizationHistoryQuality = quality;
    } else if (dimension.key === "branch") {
      result.branchId = verifiedId;
      result.branchName = verifiedName;
      result.branchHistoryQuality = quality;
    } else {
      result.departmentId = verifiedId;
      result.departmentName = verifiedName;
      result.departmentHistoryQuality = quality;
    }
  }
  return result;
}

/**
 * Rebuild the employee assignment at the end of a reporting day.
 *
 * HIRE events establish the initial assignment baseline. Later TRANSFER
 * events are reversed from newest to oldest. A dimension remains explicitly
 * unverified until its history has a baseline on or before the requested day.
 */
export function reconstructEmployeeAssignment(
  current: EmployeeAssignmentState,
  events: EmployeeAssignmentEvent[],
  day: string,
  currentDay: string,
): EmployeeAssignmentSnapshot {
  let locationId = current.locationId;
  let locationName = current.locationName;
  let specialties = [...current.specialties];
  let jobRole = current.jobRole == null ? null : String(current.jobRole);
  let firstLocationHistoryDay: string | null = null;
  let firstSpecialtyHistoryDay: string | null = null;
  let firstJobRoleHistoryDay: string | null = null;
  let completeLocationHistory = true;
  let completeSpecialtyHistory = true;
  let completeJobRoleHistory = true;
  let completeLocationNames = true;

  const orderedEvents = [...events].sort(
    (left, right) =>
      String(right.effectiveDate).localeCompare(String(left.effectiveDate)) ||
      String(right.createdAt || "").localeCompare(String(left.createdAt || "")),
  );

  for (const event of orderedEvents) {
    const effectiveDate = String(event.effectiveDate || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) continue;
    const eventType = String(event.eventType || "").toUpperCase();
    if (eventType !== "HIRE" && eventType !== "TRANSFER") continue;

    let data: unknown;
    try {
      data = JSON.parse(String(event.dataJson || "{}"));
    } catch {
      if (eventType === "TRANSFER" && effectiveDate > day) {
        completeLocationHistory = false;
        completeSpecialtyHistory = false;
        completeJobRoleHistory = false;
      }
      continue;
    }
    if (!isRecord(data)) {
      if (eventType === "TRANSFER" && effectiveDate > day) {
        completeLocationHistory = false;
        completeSpecialtyHistory = false;
      }
      continue;
    }

    if (eventType === "HIRE") {
      const baseline = isRecord(data.assignment) ? data.assignment : null;
      if (baseline) {
        if (Object.prototype.hasOwnProperty.call(baseline, "locationId")) {
          firstLocationHistoryDay = earlierDate(
            firstLocationHistoryDay,
            effectiveDate,
          );
          if (
            baseline.locationId != null &&
            (!Object.prototype.hasOwnProperty.call(baseline, "locationName") ||
              baseline.locationName == null)
          ) {
            completeLocationNames = false;
          }
        }
        if (Array.isArray(baseline.specialties)) {
          firstSpecialtyHistoryDay = earlierDate(
            firstSpecialtyHistoryDay,
            effectiveDate,
          );
        }
        if (Object.prototype.hasOwnProperty.call(baseline, "jobRole")) {
          firstJobRoleHistoryDay = earlierDate(firstJobRoleHistoryDay, effectiveDate);
        }
      }
      continue;
    }

    const assignmentBaseline = isRecord(data.assignmentBaseline)
      ? data.assignmentBaseline
      : null;
    if (assignmentBaseline) {
      if (Object.prototype.hasOwnProperty.call(assignmentBaseline, "locationId")) {
        firstLocationHistoryDay = earlierDate(
          firstLocationHistoryDay,
          effectiveDate,
        );
        if (
          assignmentBaseline.locationId != null &&
          (!Object.prototype.hasOwnProperty.call(assignmentBaseline, "locationName") ||
            assignmentBaseline.locationName == null)
        ) {
          completeLocationNames = false;
        }
      }
      if (Array.isArray(assignmentBaseline.specialties)) {
        firstSpecialtyHistoryDay = earlierDate(
          firstSpecialtyHistoryDay,
          effectiveDate,
        );
      }
      if (Object.prototype.hasOwnProperty.call(assignmentBaseline, "jobRole")) {
        firstJobRoleHistoryDay = earlierDate(firstJobRoleHistoryDay, effectiveDate);
      }
    }

    const changes = isRecord(data.transferChanges)
      ? data.transferChanges
      : null;
    if (!changes) {
      if (assignmentBaseline) continue;
      if (effectiveDate > day) {
        completeLocationHistory = false;
        completeSpecialtyHistory = false;
        completeJobRoleHistory = false;
      }
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(changes, "location_id")) {
      firstLocationHistoryDay = earlierDate(
        firstLocationHistoryDay,
        effectiveDate,
      );
      const locationChange = isRecord(changes.location_id)
        ? changes.location_id
        : null;

      if (effectiveDate > day) {
        if (
          !locationChange ||
          !Object.prototype.hasOwnProperty.call(locationChange, "from") ||
          !Object.prototype.hasOwnProperty.call(locationChange, "to")
        ) {
          completeLocationHistory = false;
        } else {
          locationId =
            locationChange.from == null ? null : String(locationChange.from);
          const names = isRecord(data.locationNames) ? data.locationNames : null;
          if (names && Object.prototype.hasOwnProperty.call(names, "from")) {
            locationName =
              names.from == null ? null : String(names.from);
            if (locationChange.from != null && names.from == null) {
              completeLocationNames = false;
            }
          } else if (locationChange.from == null) {
            locationName = null;
          } else {
            locationName = null;
            completeLocationNames = false;
          }
        }
      }
    }

    if (Object.prototype.hasOwnProperty.call(changes, "specialties_json")) {
      firstSpecialtyHistoryDay = earlierDate(
        firstSpecialtyHistoryDay,
        effectiveDate,
      );
      const specialtyChange = isRecord(changes.specialties_json)
        ? changes.specialties_json
        : null;

      if (effectiveDate > day) {
        if (
          !specialtyChange ||
          !Object.prototype.hasOwnProperty.call(specialtyChange, "from") ||
          !Object.prototype.hasOwnProperty.call(specialtyChange, "to")
        ) {
          completeSpecialtyHistory = false;
        } else {
          try {
            const parsed =
              typeof specialtyChange.from === "string"
                ? JSON.parse(specialtyChange.from)
                : specialtyChange.from;
            if (Array.isArray(parsed)) {
              specialties = parsed.map((value) => String(value));
            } else {
              completeSpecialtyHistory = false;
            }
          } catch {
            completeSpecialtyHistory = false;
          }
        }
      }
    }

    if (Object.prototype.hasOwnProperty.call(changes, "job_role")) {
      firstJobRoleHistoryDay = earlierDate(firstJobRoleHistoryDay, effectiveDate);
      const roleChange = isRecord(changes.job_role) ? changes.job_role : null;
      if (effectiveDate > day) {
        if (!roleChange ||
            !Object.prototype.hasOwnProperty.call(roleChange, "from") ||
            !Object.prototype.hasOwnProperty.call(roleChange, "to")) {
          completeJobRoleHistory = false;
        } else {
          jobRole = roleChange.from == null ? null : String(roleChange.from);
        }
      }
    }
  }

  const locationHistoryQuality: AssignmentHistoryQuality =
    day === currentDay
      ? "current-day"
      : firstLocationHistoryDay &&
          day >= firstLocationHistoryDay &&
          completeLocationHistory &&
          completeLocationNames
        ? "lifecycle-reconstructed"
        : "unverified";
  const specialtyHistoryQuality: AssignmentHistoryQuality =
    day === currentDay
      ? "current-day"
      : firstSpecialtyHistoryDay &&
          day >= firstSpecialtyHistoryDay &&
          completeSpecialtyHistory
        ? "lifecycle-reconstructed"
        : "unverified";
  const jobRoleHistoryQuality: AssignmentHistoryQuality =
    day === currentDay
      ? "current-day"
      : firstJobRoleHistoryDay &&
          day >= firstJobRoleHistoryDay &&
          completeJobRoleHistory
        ? "lifecycle-reconstructed"
        : "unverified";
  const historyQuality: AssignmentHistoryQuality =
    locationHistoryQuality === "current-day" &&
    specialtyHistoryQuality === "current-day"
      ? "current-day"
      : locationHistoryQuality === "lifecycle-reconstructed" &&
          specialtyHistoryQuality === "lifecycle-reconstructed"
        ? "lifecycle-reconstructed"
        : "unverified";

  return {
    locationId:
      locationHistoryQuality === "unverified" ? null : locationId,
    locationName:
      locationHistoryQuality === "unverified" ? null : locationName,
    specialties:
      specialtyHistoryQuality === "unverified" ? [] : specialties,
    historyQuality,
    locationHistoryQuality,
    specialtyHistoryQuality,
    jobRole: jobRoleHistoryQuality === "unverified" ? null : jobRole,
    jobRoleHistoryQuality,
    ...reconstructOrganizationalScope(current, events, day, currentDay),
  };
}
export async function materializeDay(
  env: Env,
  day: string,
  actor: any,
  employeeId?: string,
  configuredTimeZone?: string,
  evaluationTime: Date = new Date(),
) {
  const resetCutoff = await env.DB.prepare(
    "SELECT value FROM settings WHERE key='operational.reset_from_day' LIMIT 1",
  ).first<{ value: string }>();
  if (resetCutoff?.value && day < String(resetCutoff.value).slice(0, 10)) return 0;

  const configuredTimezone =
    configuredTimeZone ||
    (await getConfiguredSystemTimeZone(
      env.DB,
      env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
    ));
  const employeeQuery = employeeId
    ? `&employeeId=${encodeURIComponent(employeeId)}`
    : "";
  const request = new Request(
    `https://internal/api/manager/daily-status?date=${encodeURIComponent(day)}${employeeQuery}`,
    { method: "GET" },
  );
  const response = await handleDailyStatus(
    request,
    env,
    actor,
    false,
    undefined,
    evaluationTime,
  );
  if (!response.ok) throw new Error(`تعذر حساب حالة الدوام لليوم ${day}`);
  const payload = (await response.json()) as any;
  // Daily status resolves the effective zone for this report date from
  // timezone_history; all event windows and persisted facts must use that zone.
  const timezone = String(payload.timezone || configuredTimezone);
  const employees = Array.isArray(payload.employees) ? payload.employees : [];
  const filtered = employees.filter(
    (e: any) => !employeeId || String(e.employeeId) === employeeId,
  );
  if (!filtered.length) return 0;
  const ids = filtered
    .map((e: any) => String(e.employeeId || ""))
    .filter(Boolean);
  const createdByEmployee = new Map<string, string | null>();
  const chunkSize = 80;

  // D1/SQLite has a finite bound-variable limit. Materialization can cover
  // the entire workforce, so resolve employee creation dates in bounded chunks.
  for (let offset = 0; offset < ids.length; offset += chunkSize) {
    const chunk = ids.slice(offset, offset + chunkSize);
    const placeholders = chunk.map(() => "?").join(",");
    const createdResult = await env.DB.prepare(
      `SELECT id,created_at AS createdAt FROM employees WHERE id IN (${placeholders})`,
    )
      .bind(...chunk)
      .all<any>();

    for (const row of createdResult.results || []) {
      createdByEmployee.set(
        String(row.id),
        employeeCreatedDay(row.createdAt, timezone),
      );
    }
  }
  const currentAssignments = new Map<string, EmployeeAssignmentState>();
  const specialtyBaselineAvailable = new Set<string>();
  const jobRoleBaselineAvailable = new Set<string>();
  const employeeColumns = await env.DB.prepare("PRAGMA table_info(employees)").all<{ name: string }>();
  const hasSpecialtiesColumn = (employeeColumns.results || []).some((column) => column.name === "specialties_json");
  const locationsTable = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='locations' LIMIT 1",
  ).first<{ name: string }>();
  const organizationsTable = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='organizations' LIMIT 1",
  ).first<{ name: string }>();
  const branchesTable = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='branches' LIMIT 1",
  ).first<{ name: string }>();
  const departmentsTable = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='departments' LIMIT 1",
  ).first<{ name: string }>();
  for (let offset = 0; offset < ids.length; offset += chunkSize) {
    const chunk = ids.slice(offset, offset + chunkSize);
    const placeholders = chunk.map(() => "?").join(",");
    const rows = await env.DB.prepare(
      `SELECT employee.id,employee.location_id AS locationId,employee.job_role AS jobRole,
              employee.organization_id AS organizationId,employee.branch_id AS branchId,employee.department_id AS departmentId,
              ${locationsTable ? "location.name" : "NULL"} AS locationName,
              ${organizationsTable ? "organization.name" : "NULL"} AS organizationName,
              ${branchesTable ? "branch.name" : "NULL"} AS branchName,
              ${departmentsTable ? "department.name" : "NULL"} AS departmentName,
              ${hasSpecialtiesColumn ? "employee.specialties_json" : "'[]'"} AS specialtiesJson
         FROM employees employee
         ${locationsTable ? "LEFT JOIN locations location ON location.id=employee.location_id" : ""}
         ${organizationsTable ? "LEFT JOIN organizations organization ON organization.id=employee.organization_id" : ""}
         ${branchesTable ? "LEFT JOIN branches branch ON branch.id=employee.branch_id" : ""}
         ${departmentsTable ? "LEFT JOIN departments department ON department.id=employee.department_id" : ""}
        WHERE employee.id IN (${placeholders})`,
    ).bind(...chunk).all<any>();
    for (const row of rows.results || []) {
      let specialties: string[] = [];
      try {
        const parsed = JSON.parse(String(row.specialtiesJson || "[]"));
        if (Array.isArray(parsed)) {
          specialties = parsed.map((value) => String(value));
          if (hasSpecialtiesColumn) specialtyBaselineAvailable.add(String(row.id));
        }
      } catch {
        // Keep malformed legacy specialty data explicitly empty in the snapshot.
      }
      currentAssignments.set(String(row.id), {
        locationId: row.locationId == null ? null : String(row.locationId),
        locationName: row.locationName == null ? null : String(row.locationName),
        specialties,
        jobRole: row.jobRole == null ? null : String(row.jobRole),
        organizationId: row.organizationId == null ? null : String(row.organizationId),
        organizationName: row.organizationName == null ? null : String(row.organizationName),
        branchId: row.branchId == null ? null : String(row.branchId),
        branchName: row.branchName == null ? null : String(row.branchName),
        departmentId: row.departmentId == null ? null : String(row.departmentId),
        departmentName: row.departmentName == null ? null : String(row.departmentName),
      });
      jobRoleBaselineAvailable.add(String(row.id));
    }
  }

  const lifecycleByEmployee = new Map<string, EmployeeAssignmentEvent[]>();
  const lifecycleTable = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='employee_lifecycle_events' LIMIT 1",
  ).first<{ name: string }>();

  if (lifecycleTable) {
    for (let offset = 0; offset < ids.length; offset += chunkSize) {
      const chunk = ids.slice(offset, offset + chunkSize);
      const placeholders = chunk.map(() => "?").join(",");
      const rows = await env.DB.prepare(
        `SELECT
           employee_id AS employeeId,
           event_type AS eventType,
           effective_date AS effectiveDate,
           data_json AS dataJson,
           created_at AS createdAt
         FROM employee_lifecycle_events
         WHERE employee_id IN (${placeholders})
           AND event_type IN ('HIRE','TRANSFER')
         ORDER BY effective_date DESC,created_at DESC,id DESC`,
      ).bind(...chunk).all<EmployeeAssignmentEvent & { employeeId: string }>();

      for (const row of rows.results || []) {
        const key = String(row.employeeId);
        const list = lifecycleByEmployee.get(key) || [];
        list.push(row);
        lifecycleByEmployee.set(key, list);
      }
    }
  }

  const currentDay = localDayNow(configuredTimezone, evaluationTime);

  // Existing employees may predate lifecycle assignment snapshots. Capture
  // their current assignment once so future reports have a trustworthy starting
  // point without pretending that this baseline proves earlier history.
  if (lifecycleTable) {
    const [immutableTriggers, auditTable] = await Promise.all([
      env.DB.prepare(
        "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN ('employee_lifecycle_immutable_update','employee_lifecycle_immutable_delete')",
      ).all<{ name: string }>(),
      env.DB.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='enterprise_audit_log' LIMIT 1",
      ).first<{ name: string }>(),
    ]);
    const triggerNames = new Set(
      (immutableTriggers.results || []).map((row) => row.name),
    );

    if (
      auditTable &&
      triggerNames.has("employee_lifecycle_immutable_update") &&
      triggerNames.has("employee_lifecycle_immutable_delete")
    ) {
      const baselineDay = currentDay;
      const baselineTimestamp = evaluationTime.toISOString();
      const baselineActorId = "system:assignment-history-baseline";
      const baselineReason =
        "بدء توثيق الارتباط الوظيفي والموقع والاختصاص والمسمى من تاريخ تفعيل السجل التاريخي";
      const pendingBaselines: Array<{
        employeeId: string;
        eventId: string;
        auditId: string;
        dataJson: string;
        hasLocation: boolean;
        hasSpecialties: boolean;
        hasJobRole: boolean;
      }> = [];

      const hasDimensionHistory = (
        events: EmployeeAssignmentEvent[],
        dimension: "location" | "specialties" | "jobRole" | "organization" | "branch" | "department",
      ) =>
        events.some((event) => {
          let data: unknown;
          try {
            data = JSON.parse(String(event.dataJson || "{}"));
          } catch {
            return false;
          }
          if (!isRecord(data)) return false;
          const eventType = String(event.eventType || "").toUpperCase();
          const scopeIdKey = dimension === "organization" ? "organizationId" : dimension === "branch" ? "branchId" : "departmentId";
          const scopeChangeKey = dimension === "organization" ? "organization_id" : dimension === "branch" ? "branch_id" : "department_id";
          const hasDimension = (record: Record<string, any>) =>
            dimension === "location" ? Object.prototype.hasOwnProperty.call(record, "locationId")
              : dimension === "specialties" ? Array.isArray(record.specialties)
                : dimension === "jobRole" ? Object.prototype.hasOwnProperty.call(record, "jobRole")
                  : Object.prototype.hasOwnProperty.call(record, scopeIdKey);

          if (eventType === "HIRE" && isRecord(data.assignment)) return hasDimension(data.assignment);
          if (eventType !== "TRANSFER") return false;
          if (isRecord(data.assignmentBaseline) && hasDimension(data.assignmentBaseline)) return true;
          if (!isRecord(data.transferChanges)) return false;
          const changeKey = dimension === "location" ? "location_id"
            : dimension === "specialties" ? "specialties_json"
              : dimension === "jobRole" ? "job_role" : scopeChangeKey;
          return Object.prototype.hasOwnProperty.call(data.transferChanges, changeKey);
        });

      for (const id of ids) {
        const current = currentAssignments.get(id);
        if (!current) continue;
        const employeeEvents = lifecycleByEmployee.get(id) || [];
        const hasLocationHistory = hasDimensionHistory(
          employeeEvents,
          "location",
        );
        const hasSpecialtyHistory = hasDimensionHistory(
          employeeEvents,
          "specialties",
        );
        const hasJobRoleHistory = hasDimensionHistory(employeeEvents, "jobRole");
        const hasOrganizationHistory = hasDimensionHistory(employeeEvents, "organization");
        const hasBranchHistory = hasDimensionHistory(employeeEvents, "branch");
        const hasDepartmentHistory = hasDimensionHistory(employeeEvents, "department");
        const assignmentBaseline: Record<string, unknown> = {};

        if (!hasLocationHistory) {
          assignmentBaseline.locationId = current.locationId;
          assignmentBaseline.locationName = current.locationName;
        }
        if (
          !hasSpecialtyHistory &&
          specialtyBaselineAvailable.has(id)
        ) {
          assignmentBaseline.specialties = current.specialties;
        }
        if (!hasJobRoleHistory && jobRoleBaselineAvailable.has(id)) {
          assignmentBaseline.jobRole = current.jobRole;
        }
        if (!hasOrganizationHistory && organizationsTable) {
          assignmentBaseline.organizationId = current.organizationId ?? null;
          assignmentBaseline.organizationName = current.organizationName ?? null;
        }
        if (!hasBranchHistory && branchesTable) {
          assignmentBaseline.branchId = current.branchId ?? null;
          assignmentBaseline.branchName = current.branchName ?? null;
        }
        if (!hasDepartmentHistory && departmentsTable) {
          assignmentBaseline.departmentId = current.departmentId ?? null;
          assignmentBaseline.departmentName = current.departmentName ?? null;
        }

        const hasLocation = Object.prototype.hasOwnProperty.call(
          assignmentBaseline,
          "locationId",
        );
        const hasSpecialties = Array.isArray(assignmentBaseline.specialties);
        const hasJobRole = Object.prototype.hasOwnProperty.call(assignmentBaseline, "jobRole");
        const hasOrganization = Object.prototype.hasOwnProperty.call(assignmentBaseline, "organizationId");
        const hasBranch = Object.prototype.hasOwnProperty.call(assignmentBaseline, "branchId");
        const hasDepartment = Object.prototype.hasOwnProperty.call(assignmentBaseline, "departmentId");
        if (!hasLocation && !hasSpecialties && !hasJobRole && !hasOrganization && !hasBranch && !hasDepartment) continue;

        const eventId = crypto.randomUUID();
        pendingBaselines.push({
          employeeId: id,
          eventId,
          auditId: crypto.randomUUID(),
          dataJson: JSON.stringify({
            source: "assignment-history-baseline",
            assignmentBaseline,
          }),
          hasLocation,
          hasSpecialties,
          hasJobRole,
        });
      }

      for (let offset = 0; offset < pendingBaselines.length; offset += 40) {
        const chunk = pendingBaselines.slice(offset, offset + 40);
        const statements: D1PreparedStatement[] = [];

        for (const baseline of chunk) {
          const detail = JSON.stringify({
            effectiveDate: baselineDay,
            reason: baselineReason,
            source: "assignment-history-baseline",
            dimensions: {
              location: baseline.hasLocation,
              specialties: baseline.hasSpecialties,
              jobRole: baseline.hasJobRole,
              organization: Object.prototype.hasOwnProperty.call(JSON.parse(baseline.dataJson).assignmentBaseline || {}, "organizationId"),
              branch: Object.prototype.hasOwnProperty.call(JSON.parse(baseline.dataJson).assignmentBaseline || {}, "branchId"),
              department: Object.prototype.hasOwnProperty.call(JSON.parse(baseline.dataJson).assignmentBaseline || {}, "departmentId"),
            },
          });
          statements.push(
            env.DB.prepare(
              `INSERT INTO employee_lifecycle_events
                (id,employee_id,event_type,effective_date,data_json,reason,created_by,created_at)
               SELECT ?,?,'TRANSFER',?,?,?,?,?
               WHERE NOT EXISTS (
                 SELECT 1
                   FROM employee_lifecycle_events
                  WHERE employee_id=?
                    AND event_type='TRANSFER'
                    AND data_json LIKE '%"source":"assignment-history-baseline"%'
                    AND (?=0 OR data_json LIKE '%"locationId"%')
                    AND (?=0 OR data_json LIKE '%"specialties"%')
                    AND (?=0 OR data_json LIKE '%"jobRole"%')
                    AND (?=0 OR data_json LIKE '%"organizationId"%')
                    AND (?=0 OR data_json LIKE '%"branchId"%')
                    AND (?=0 OR data_json LIKE '%"departmentId"%')
               )`,
            ).bind(
              baseline.eventId,
              baseline.employeeId,
              baselineDay,
              baseline.dataJson,
              baselineReason,
              baselineActorId,
              baselineTimestamp,
              baseline.employeeId,
              baseline.hasLocation ? 1 : 0,
              baseline.hasSpecialties ? 1 : 0,
              baseline.hasJobRole ? 1 : 0,
              Object.prototype.hasOwnProperty.call(JSON.parse(baseline.dataJson).assignmentBaseline || {}, "organizationId") ? 1 : 0,
              Object.prototype.hasOwnProperty.call(JSON.parse(baseline.dataJson).assignmentBaseline || {}, "branchId") ? 1 : 0,
              Object.prototype.hasOwnProperty.call(JSON.parse(baseline.dataJson).assignmentBaseline || {}, "departmentId") ? 1 : 0,
            ),
            env.DB.prepare(
              `INSERT INTO enterprise_audit_log
                (id,actor_id,actor_name,action,subject,detail,timestamp)
               SELECT ?,?,?,?,?,?,?
               WHERE EXISTS (
                 SELECT 1 FROM employee_lifecycle_events WHERE id=?
               )`,
            ).bind(
              baseline.auditId,
              baselineActorId,
              "النظام",
              "employee:lifecycle:assignment-baseline",
              baseline.employeeId,
              detail,
              baselineTimestamp,
              baseline.eventId,
            ),
          );
        }

        try {
          await env.DB.batch(statements);
        } catch (error) {
          console.error("[assignment-history] baseline seed failed", {
            employeeCount: chunk.length,
            error:
              error instanceof Error
                ? error.message.slice(0, 300)
                : "Unknown database failure",
          });
        }
      }

      // Reload persisted baselines rather than trusting local candidates: another
      // report request may have won the conditional insert concurrently.
      for (let offset = 0; offset < ids.length; offset += chunkSize) {
        const chunk = ids.slice(offset, offset + chunkSize);
        const placeholders = chunk.map(() => "?").join(",");
        let baselineRows: {
          results?: Array<EmployeeAssignmentEvent & { employeeId: string }>;
        };
        try {
          baselineRows = await env.DB.prepare(
            `SELECT
               employee_id AS employeeId,
               event_type AS eventType,
               effective_date AS effectiveDate,
               data_json AS dataJson,
               created_at AS createdAt
             FROM employee_lifecycle_events
             WHERE employee_id IN (${placeholders})
               AND event_type='TRANSFER'
               AND data_json LIKE '%"source":"assignment-history-baseline"%'
             ORDER BY effective_date DESC,created_at DESC,id DESC`,
          ).bind(...chunk).all<EmployeeAssignmentEvent & { employeeId: string }>();
        } catch (error) {
          console.error("[assignment-history] baseline reload failed", {
            employeeCount: chunk.length,
            error:
              error instanceof Error
                ? error.message.slice(0, 300)
                : "Unknown database failure",
          });
          continue;
        }

        for (const row of baselineRows.results || []) {
          const key = String(row.employeeId);
          const existing = lifecycleByEmployee.get(key) || [];
          if (
            !existing.some(
              (event) =>
                event.eventType === "TRANSFER" &&
                String(event.dataJson).includes(
                  '"source":"assignment-history-baseline"',
                ),
            )
          ) {
            existing.push(row);
            lifecycleByEmployee.set(key, existing);
          }
        }
      }
    }
  }

  const assignmentByEmployee = new Map<string, EmployeeAssignmentSnapshot>();

  for (const id of ids) {
    const current = currentAssignments.get(id) || {
      locationId: null,
      locationName: null,
      specialties: [],
      jobRole: null,
    };
    const events = lifecycleByEmployee.get(id) || [];
    assignmentByEmployee.set(
      id,
      reconstructEmployeeAssignment(current, events, day, currentDay),
    );
  }
  const splitScheduleByEmployee = new Map<string, EffectiveSplitAssignment>();
  const scheduleAssignmentsTable = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='schedule_assignments' LIMIT 1",
  ).first<{ name: string }>();
  if (scheduleAssignmentsTable) {
    for (let offset = 0; offset < ids.length; offset += chunkSize) {
      const chunk = ids.slice(offset, offset + chunkSize);
      if (!chunk.length) continue;
      const placeholders = chunk.map(() => "?").join(",");
      const rows = await env.DB.prepare(
        `SELECT id,employee_id AS employeeId,
                effective_from AS effectiveFrom,effective_to AS effectiveTo,
                schedule_json AS scheduleJson,policy_version AS policyVersion,
                created_at AS createdAt,created_by AS createdBy,reason
           FROM schedule_assignments
          WHERE effective_from<=?
            AND (effective_to IS NULL OR effective_to>=?)
            AND employee_id IN (${placeholders})
          ORDER BY employee_id ASC,effective_from DESC,created_at DESC,id DESC`,
      ).bind(day, day, ...chunk).all<any>();
      const seen = new Set<string>();
      for (const row of rows.results || []) {
        const id = String(row.employeeId || "");
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const assignment = parseEffectiveSplitAssignment(row);
        if (assignment) splitScheduleByEmployee.set(id, assignment);
      }
    }
  }

  const eligible = filtered.filter((e: any) => {
    const createdDay = createdByEmployee.get(String(e.employeeId));
    // Do not overwrite an existing historical fact with a result calculated
    // from today's schedule when no effective-dated schedule evidence exists.
    const hasValidatedSplitSchedule = splitScheduleByEmployee.has(String(e.employeeId));
    return (!createdDay || day >= createdDay) &&
      (e.scheduleHistoryQuality !== "unverified" || hasValidatedSplitSchedule) &&
      e.nameHistoryQuality !== "unverified" &&
      e.jobNumberHistoryQuality !== "unverified";
  });
  if (!eligible.length) {
    const unverifiedHistoricalInputs = filtered.some((e: any) => {
      const createdDay = createdByEmployee.get(String(e.employeeId));
      const employeeExisted = !createdDay || day >= createdDay;
      return employeeExisted && (
        e.scheduleHistoryQuality === "unverified" ||
        e.nameHistoryQuality === "unverified" ||
        e.jobNumberHistoryQuality === "unverified"
      );
    });
    if (unverifiedHistoricalInputs) {
      throw new Error(
        `تعذر إعادة بناء حقائق الحضور لليوم ${day}: سجل الجدول أو هوية الموظف التاريخية غير مكتمل`,
      );
    }
    return 0;
  }
  const enterpriseSplitFacts = new Map<string, any>();
  const splitEmployees = eligible.filter((employee: any) =>
    splitScheduleByEmployee.has(String(employee.employeeId || "")),
  );
  const splitEvaluations = await evaluateEmployees(
    { DB: env.DB, APP_TIMEZONE: timezone },
    splitEmployees.map((employee: any) => String(employee.employeeId)),
    day,
    day,
    { asOf: evaluationTime, timezone },
  );
  const splitEvaluationByEmployee = new Map(
    splitEvaluations.map((evaluation) => [evaluation.employee.id, evaluation]),
  );
  for (const employee of splitEmployees) {
    const id = String(employee.employeeId || "");
    const assignment = splitScheduleByEmployee.get(id);
    if (!assignment) continue;

    const evaluated = splitEvaluationByEmployee.get(id);
    if (!evaluated) {
      throw new Error(
        `تعذر تقييم جدول الموظف متعدد المقاطع في اليوم ${day}: ${id}`,
      );
    }

    const dayEntries = evaluated.evaluations.filter(
      (entry) => entry.attendanceDay === day,
    );
    const dayEvaluations = dayEntries.map((entry) => entry.evaluation);
    const dayStatus = combineEvaluations(
      {
        id,
        name: String(employee.employeeName || evaluated.employee.name || ""),
        jobNumber: String(employee.jobNumber || evaluated.employee.jobNumber || ""),
      },
      day,
      dayEvaluations,
    );
    const eventById = new Map(evaluated.events.map((event) => [event.eventId, event]));
    const belongsToReportingDay = (event: EffectiveTimeEvent) => {
      const timestamp = Date.parse(event.effectiveOccurredAt);
      if (!Number.isFinite(timestamp)) return false;
      const eventTimezone = event.timezone || timezone;
      const startOfDay = localMidnightUtc(day, eventTimezone).getTime();
      const startOfNextDay = localMidnightUtc(addDays(day, 1), eventTimezone).getTime();
      return timestamp >= startOfDay && timestamp < startOfNextDay;
    };
    const daySegmentStart = dayEvaluations.reduce(
      (minimum, item) => Math.min(minimum, Date.parse(item.scheduledStart)),
      Number.POSITIVE_INFINITY,
    );
    const daySegmentEnd = dayEvaluations.reduce(
      (maximum, item) => Math.max(maximum, Date.parse(item.scheduledEnd)),
      Number.NEGATIVE_INFINITY,
    );
    const dayUnassignedEvents = evaluated.pairing.unassigned.filter((event) => {
      const timestamp = Date.parse(event.effectiveOccurredAt);
      return belongsToReportingDay(event) ||
        (Number.isFinite(timestamp) &&
          timestamp >= daySegmentStart &&
          timestamp <= daySegmentEnd);
    });
    const rawEventIds = [
      ...new Set([
        ...dayEvaluations.flatMap((item) => item.provenance.eventIds),
        ...evaluated.events.filter(belongsToReportingDay).map((event) => event.eventId),
        ...dayUnassignedEvents.map((event) => event.eventId),
      ]),
    ].sort();
    const dayRawEvents = rawEventIds
      .map((eventId) => eventById.get(eventId))
      .filter((event): event is NonNullable<typeof event> => Boolean(event));
    const dayRawEventIdSet = new Set(rawEventIds);
    const correctionIds = [
      ...new Set(
        dayRawEvents.flatMap((event) =>
          event.corrections.map((correction) => correction.correctionId),
        ),
      ),
    ].sort();
    const permissionMinutes = intervalMinutesByKind(
      evaluated.approvedLeaveIntervals,
      dayEntries,
      "permission",
    );
    const hourlyLeaveMinutes = intervalMinutesByKind(
      evaluated.approvedLeaveIntervals,
      dayEntries,
      "hourly-leave",
    );
    const intervalExcusedMinutes = Math.max(
      0,
      dayStatus.minutes.scheduled - dayStatus.minutes.expected,
    );
    const boundedPermissionMinutes = Math.min(
      permissionMinutes,
      intervalExcusedMinutes,
    );
    const boundedHourlyLeaveMinutes = Math.min(
      hourlyLeaveMinutes,
      Math.max(0, intervalExcusedMinutes - boundedPermissionMinutes),
    );
    const approvedExcusedMinutes = Math.max(
      0,
      intervalExcusedMinutes -
        boundedPermissionMinutes -
        boundedHourlyLeaveMinutes,
    );
    const shiftById = new Map(
      evaluated.pairing.shifts.map((shift) => [shift.shiftId, shift]),
    );
    const segments = dayEntries.map(({ evaluation }) => {
      const pairedShift = shiftById.get(evaluation.shiftId);
      return {
        shiftId: evaluation.shiftId,
        scheduleAssignmentId: evaluation.scheduleAssignmentId,
        scheduledStart: evaluation.scheduledStart,
        scheduledEnd: evaluation.scheduledEnd,
        actualStart: evaluation.actualStart,
        actualEnd: evaluation.actualEnd,
        shiftStatus: evaluation.shiftStatus,
        status: evaluation.status,
        breakMinutes: pairedShift?.breakMinutes || 0,
        paidBreakMinutes: pairedShift?.paidBreakMinutes || 0,
        unpaidBreakMinutes: pairedShift?.unpaidBreakMinutes || 0,
        minutes: evaluation.minutes,
        exceptions: evaluation.exceptions,
        provenance: evaluation.provenance,
      };
    });
    const exceptionCodes = [
      ...new Set([
        ...dayEvaluations.flatMap((item) => item.exceptions.map((exception) => exception.code)),
        ...evaluated.pairing.exceptions
          .filter((exception) => exception.eventIds.some((eventId) => dayRawEventIdSet.has(eventId)))
          .map((exception) => exception.code),
      ]),
    ].sort();
    const dayLeaveRequestIds = [
      ...new Set(
        evaluated.approvedLeaveIntervals
          .filter((interval) => {
            const intervalStart = Date.parse(interval.startAt);
            const intervalEnd = Date.parse(interval.endAt);
            return Number.isFinite(intervalStart) &&
              Number.isFinite(intervalEnd) &&
              intervalEnd > intervalStart &&
              dayEntries.some(({ evaluation }) => {
                const segmentStart = Date.parse(evaluation.scheduledStart);
                const segmentEnd = Date.parse(evaluation.scheduledEnd);
                return Number.isFinite(segmentStart) &&
                  Number.isFinite(segmentEnd) &&
                  intervalStart < segmentEnd &&
                  intervalEnd > segmentStart;
              });
          })
          .map((interval) => interval.requestId),
      ),
    ].sort();
    enterpriseSplitFacts.set(id, {
      assignment,
      dayStatus,
      rawEventIds,
      correctionIds,
      inputHash: inputsHash(
        dayEvaluations.map((item) => item.provenance.inputsHash).sort(),
      ),
      unassignedEventIds: dayUnassignedEvents
        .map((event) => event.eventId)
        .sort(),
      segments,
      permissionMinutes: boundedPermissionMinutes,
      hourlyLeaveMinutes: boundedHourlyLeaveMinutes,
      approvedExcusedMinutes,
      leaveRequestIds: dayLeaveRequestIds,
      open: dayEvaluations.some((item) =>
        ["OPEN", "MISSING_CHECK_OUT", "OVERDUE_OPEN_SHIFT"].includes(item.shiftStatus),
      ),
      exceptionCode: exceptionCodes.length ? exceptionCodes.join(",") : null,
    });
  }

  const start = localMidnightUtc(addDays(day, -7), timezone).toISOString();
  const end = localMidnightUtc(addDays(day, 8), timezone).toISOString();
  const eventsResult = employeeId
    ? await env.DB.prepare(
        "SELECT id,employee_id AS employeeId,type,timestamp FROM attendance WHERE timestamp>=? AND timestamp<? AND employee_id=? ORDER BY timestamp ASC",
      )
        .bind(start, end, employeeId)
        .all<any>()
    : await env.DB.prepare(
        "SELECT id,employee_id AS employeeId,type,timestamp FROM attendance WHERE timestamp>=? AND timestamp<? ORDER BY timestamp ASC",
      )
        .bind(start, end)
        .all<any>();
  const eventsByEmployee = new Map<string, any[]>();
  for (const event of eventsResult.results || []) {
    const id = String(event.employeeId || "");
    if (!id) continue;
    const list = eventsByEmployee.get(id) || [];
    list.push(event);
    eventsByEmployee.set(id, list);
  }
  const requestResult = employeeId
    ? await env.DB.prepare(
        "SELECT id,employee_id AS employeeId,type,status,start_date AS startDate,end_date AS endDate,created_at AS createdAt FROM requests WHERE employee_id=? AND status IN ('approved','confirmed')",
      )
        .bind(employeeId)
        .all<any>()
    : await env.DB.prepare(
        "SELECT id,employee_id AS employeeId,type,status,start_date AS startDate,end_date AS endDate,created_at AS createdAt FROM requests WHERE status IN ('approved','confirmed')",
      ).all<any>();
  const requestsByEmployee = new Map<string, any[]>();
  for (const requestRow of requestResult.results || []) {
    const id = String(requestRow.employeeId || "");
    if (!id) continue;
    const requestStart = String(
      requestRow.startDate || requestRow.createdAt || "",
    ).slice(0, 10);
    const requestEnd = String(
      requestRow.endDate || requestRow.startDate || requestRow.createdAt || "",
    ).slice(0, 10);
    if (!requestStart || !requestEnd || requestStart > day || day > requestEnd)
      continue;
    const list = requestsByEmployee.get(id) || [];
    list.push(requestRow);
    requestsByEmployee.set(id, list);
  }
  const hrLeaveRequestResult = employeeId
    ? await env.DB.prepare(
        `SELECT id,employee_id AS employeeId,start_at AS startAt,
                COALESCE(effective_end_at,actual_return_at,end_at) AS endAt,
                reason,status
           FROM hr_leave_requests
          WHERE employee_id=?
            AND (status IN ('approved','extended','partially_cancelled')
              OR completed_at IS NOT NULL OR actual_return_at IS NOT NULL)
            AND start_at < ? AND COALESCE(effective_end_at,actual_return_at,end_at) > ?`,
      )
        .bind(employeeId, end, start)
        .all<any>()
    : await env.DB.prepare(
        `SELECT id,employee_id AS employeeId,start_at AS startAt,
                COALESCE(effective_end_at,actual_return_at,end_at) AS endAt,
                reason,status
           FROM hr_leave_requests
          WHERE (status IN ('approved','extended','partially_cancelled')
              OR completed_at IS NOT NULL OR actual_return_at IS NOT NULL)
            AND start_at < ? AND COALESCE(effective_end_at,actual_return_at,end_at) > ?`,
      )
        .bind(end, start)
        .all<any>();
  for (const hrRequest of hrLeaveRequestResult.results || []) {
    const id = String(hrRequest.employeeId || "");
    if (!id) continue;
    const requestStart = dayKey(new Date(hrRequest.startAt), timezone);
    const requestEnd = dayKey(new Date(hrRequest.endAt), timezone);
    if (requestStart > day || day > requestEnd) continue;
    const list = requestsByEmployee.get(id) || [];
    list.push(hrRequest);
    requestsByEmployee.set(id, list);
  }
  const auditStart = localMidnightUtc(addDays(day, -7), timezone).toISOString(),
    auditEnd = localMidnightUtc(addDays(day, 8), timezone).toISOString();
  const auditTable = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='audit'",
  ).first<{ name: string }>();
  const auditResult = !auditTable
    ? { results: [] as any[] }
    : employeeId
      ? await env.DB.prepare(
          "SELECT id,employee_id AS employeeId,timestamp FROM audit WHERE employee_id=? AND timestamp>=? AND timestamp<? ORDER BY timestamp ASC",
        )
          .bind(employeeId, auditStart, auditEnd)
          .all<any>()
      : await env.DB.prepare(
          "SELECT id,employee_id AS employeeId,timestamp FROM audit WHERE timestamp>=? AND timestamp<? ORDER BY timestamp ASC",
        )
          .bind(auditStart, auditEnd)
          .all<any>();
  const auditsByEmployee = new Map<string, any[]>();
  for (const auditRow of auditResult.results || []) {
    const id = String(auditRow.employeeId || "");
    if (!id) continue;
    const list = auditsByEmployee.get(id) || [];
    list.push(auditRow);
    auditsByEmployee.set(id, list);
  }
  const statements: D1PreparedStatement[] = [];
  const today = localDayNow(configuredTimezone, evaluationTime);
  const quality = day === today ? "exact" : "reconstructed";
  const qualityReason =
    day === today
      ? "محسوب من بيانات اليوم الحالية"
      : "أعيد بناؤه من السجلات التاريخية المتاحة؛ لا توجد لقطة جدول تاريخية كاملة";
  const dayStartMs = localMidnightUtc(day, timezone).getTime(),
    dayEndMs = localMidnightUtc(addDays(day, 1), timezone).getTime();
  const preserveHigherQualityFact = `(
    (
      attendance_reporting_facts.historical_data_quality = 'exact'
      AND excluded.historical_data_quality <> 'exact'
      AND attendance_reporting_facts.calculation_version = excluded.calculation_version
      AND COALESCE(attendance_reporting_facts.employee_name, '') = COALESCE(excluded.employee_name, '')
      AND COALESCE(attendance_reporting_facts.job_number, '') = COALESCE(excluded.job_number, '')
      AND COALESCE(attendance_reporting_facts.location_id, '') = COALESCE(excluded.location_id, '')
      AND COALESCE(attendance_reporting_facts.attendance_event_ids_json, '[]') = COALESCE(excluded.attendance_event_ids_json, '[]')
      AND COALESCE(attendance_reporting_facts.request_ids_json, '[]') = COALESCE(excluded.request_ids_json, '[]')
      AND COALESCE(attendance_reporting_facts.audit_ids_json, '[]') = COALESCE(excluded.audit_ids_json, '[]')
      AND COALESCE(CASE WHEN json_valid(attendance_reporting_facts.schedule_snapshot_json) THEN json_extract(attendance_reporting_facts.schedule_snapshot_json, '$.enterprise.rawEventIds') END, '') = COALESCE(json_extract(excluded.schedule_snapshot_json, '$.enterprise.rawEventIds'), '')
      AND COALESCE(CASE WHEN json_valid(attendance_reporting_facts.schedule_snapshot_json) THEN json_extract(attendance_reporting_facts.schedule_snapshot_json, '$.enterprise.correctionIds') END, '') = COALESCE(json_extract(excluded.schedule_snapshot_json, '$.enterprise.correctionIds'), '')
      AND COALESCE(CASE WHEN json_valid(attendance_reporting_facts.schedule_snapshot_json) THEN json_extract(attendance_reporting_facts.schedule_snapshot_json, '$.enterprise.inputHash') END, '') = COALESCE(json_extract(excluded.schedule_snapshot_json, '$.enterprise.inputHash'), '')
      AND COALESCE(CASE WHEN json_valid(attendance_reporting_facts.schedule_snapshot_json) THEN json_extract(attendance_reporting_facts.schedule_snapshot_json, '$.scheduleType') END, '') = COALESCE(json_extract(excluded.schedule_snapshot_json, '$.scheduleType'), '')
      AND COALESCE(CASE WHEN json_valid(attendance_reporting_facts.schedule_snapshot_json) THEN json_extract(attendance_reporting_facts.schedule_snapshot_json, '$.scheduledStart') END, '') = COALESCE(json_extract(excluded.schedule_snapshot_json, '$.scheduledStart'), '')
      AND COALESCE(CASE WHEN json_valid(attendance_reporting_facts.schedule_snapshot_json) THEN json_extract(attendance_reporting_facts.schedule_snapshot_json, '$.scheduledEnd') END, '') = COALESCE(json_extract(excluded.schedule_snapshot_json, '$.scheduledEnd'), '')
      AND COALESCE(CASE WHEN json_valid(attendance_reporting_facts.schedule_snapshot_json) THEN json_extract(attendance_reporting_facts.schedule_snapshot_json, '$.expectedMinutes') END, -1) = COALESCE(json_extract(excluded.schedule_snapshot_json, '$.expectedMinutes'), -1)
      AND COALESCE(CASE WHEN json_valid(attendance_reporting_facts.schedule_snapshot_json) THEN json_extract(attendance_reporting_facts.schedule_snapshot_json, '$.timezone') END, '') = COALESCE(json_extract(excluded.schedule_snapshot_json, '$.timezone'), '')
      AND COALESCE(CASE WHEN json_valid(attendance_reporting_facts.schedule_snapshot_json) THEN json_extract(attendance_reporting_facts.schedule_snapshot_json, '$.permissionMinutes') END, -1) = COALESCE(json_extract(excluded.schedule_snapshot_json, '$.permissionMinutes'), -1)
      AND COALESCE(CASE WHEN json_valid(attendance_reporting_facts.schedule_snapshot_json) THEN json_extract(attendance_reporting_facts.schedule_snapshot_json, '$.hourlyLeaveMinutes') END, -1) = COALESCE(json_extract(excluded.schedule_snapshot_json, '$.hourlyLeaveMinutes'), -1)
      AND COALESCE(CASE WHEN json_valid(attendance_reporting_facts.schedule_snapshot_json) THEN json_extract(attendance_reporting_facts.schedule_snapshot_json, '$.approvedExcusedMinutes') END, -1) = COALESCE(json_extract(excluded.schedule_snapshot_json, '$.approvedExcusedMinutes'), -1)
    )
    OR (
      attendance_reporting_facts.historical_data_quality = 'reconstructed'
      AND excluded.historical_data_quality = 'incomplete'
    )
  )`;
  for (const e of eligible) {
    const id = String(e.employeeId || "");
    if (!id) continue;
    const splitFact = enterpriseSplitFacts.get(id);
    const isRotation = !splitFact &&
      String(e.scheduleType || "").toUpperCase() === "ROTATION";
    const dailyRotationAttendance =
      isRotation && Boolean(e.rotationDailyAttendanceEnabled);
    const events = (eventsByEmployee.get(id) || []).filter((x) => {
      const ts = Date.parse(String(x.timestamp));
      if (!Number.isFinite(ts)) return false;
      if (splitFact) {
        return splitFact.segments.some((segment: any) => {
          const segmentStart = Date.parse(String(segment.scheduledStart || ""));
          const segmentEnd = Date.parse(String(segment.scheduledEnd || ""));
          return Number.isFinite(segmentStart) &&
            Number.isFinite(segmentEnd) &&
            ts >= segmentStart &&
            ts <= segmentEnd;
        });
      }
      if (
        isRotation &&
        !dailyRotationAttendance &&
        e.scheduledStart &&
        e.scheduledEnd
      ) {
        const shiftStartMs = Date.parse(String(e.scheduledStart));
        const shiftEndMs = Date.parse(String(e.scheduledEnd));
        if (!Number.isFinite(shiftStartMs) || !Number.isFinite(shiftEndMs)) {
          return false;
        }
        const shiftEndDay = new Intl.DateTimeFormat("en-CA", {
          timeZone: timezone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date(shiftEndMs));
        const checkoutCutoffMs = localMidnightUtc(
          addDays(shiftEndDay, 1),
          timezone,
        ).getTime();
        return ts >= shiftStartMs && ts < checkoutCutoffMs;
      }
      const scheduledStartMs = Date.parse(String(e.scheduledStart || ""));
      const scheduledEndMs = Date.parse(String(e.scheduledEnd || ""));
      if (
        Number.isFinite(scheduledStartMs) &&
        Number.isFinite(scheduledEndMs)
      ) {
        // Keep source events attached to the actual shift interval. This is
        // essential for overnight ADMIN shifts whose check-in belongs to the
        // previous calendar day while the reporting day is the shift's active
        // continuation after midnight.
        const endLocalDay = new Intl.DateTimeFormat("en-CA", {
          timeZone: timezone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date(scheduledEndMs));
        const checkoutCutoffMs = localMidnightUtc(
          addDays(endLocalDay, 1),
          timezone,
        ).getTime();
        return ts >= scheduledStartMs && ts < checkoutCutoffMs;
      }
      return ts >= dayStartMs && ts < dayEndMs;
    });
    const ins = events.filter((x) => String(x.type) === "check-in");
    const outs = events.filter((x) => String(x.type) === "check-out");
    const checkInAt = splitFact
      ? splitFact.dayStatus.actualStart
      : String(e.checkInAt || ins[0]?.timestamp || "") || null;
    const checkOutAt = splitFact
      ? splitFact.dayStatus.actualEnd
      : String(e.checkOutAt || outs[outs.length - 1]?.timestamp || "") || null;
    const workedMinutes = splitFact
      ? splitFact.dayStatus.minutes.actual
      : e.workedMinutes ?? null;
    const expectedMinutes = splitFact
      ? splitFact.dayStatus.minutes.expected
      : e.expectedMinutes ?? null;
    const lateMinutes = splitFact
      ? Number(splitFact.dayStatus.minutes.late || 0)
      : Number(e.lateMinutes || 0);
    const earlyLeaveMinutes = splitFact
      ? Number(splitFact.dayStatus.minutes.earlyLeave || 0)
      : Number(e.earlyLeaveMinutes || 0);
    const overtimeMinutes = splitFact
      ? Number(splitFact.dayStatus.minutes.overtime || 0)
      : Number(e.overtimeMinutes || 0);
    const permissionMinutes = splitFact
      ? Number(splitFact.permissionMinutes || 0)
      : Number(e.permissionMinutes || 0);
    const hourlyLeaveMinutes = splitFact
      ? Number(splitFact.hourlyLeaveMinutes || 0)
      : Number(e.hourlyLeaveMinutes || 0);
    const approvedExcusedMinutes = splitFact
      ? Number(splitFact.approvedExcusedMinutes || 0)
      : Number(e.approvedExcusedMinutes || 0);
    const exceptionCode = splitFact
      ? splitFact.exceptionCode
      : e.exceptionCode || null;
    const open = splitFact
      ? (splitFact.open ? 1 : 0)
      : exceptionCode === "MISSING_CHECKOUT" ? 1 : 0;
    const factStatus = splitFact
      ? factStatusFromEnterprise(splitFact.dayStatus.status)
      : String(e.status || "INVALID") === "OPEN"
        ? "PRESENT"
        : String(e.status || "INVALID");
    const factScheduleType = splitFact
      ? splitFact.assignment.schedule.kind === "SPLIT" ||
        splitFact.assignment.schedule.segments.length > 1
        ? "SPLIT"
        : splitFact.assignment.schedule.kind
      : String(e.scheduleType || "ADMIN");
    const factScheduledStart = splitFact
      ? splitFact.dayStatus.scheduledStart
      : e.scheduledStart || null;
    const factScheduledEnd = splitFact
      ? splitFact.dayStatus.scheduledEnd
      : e.scheduledEnd || null;
    const requests = requestsByEmployee.get(id) || [];
    const requestIds = [
      ...new Set([
        ...requests.map((request) => String(request.id)),
        ...(splitFact?.leaveRequestIds || []),
      ]),
    ].sort();
    const audits = (auditsByEmployee.get(id) || []).filter((x) => {
      const ts = Date.parse(String(x.timestamp));
      if (!Number.isFinite(ts)) return false;
      if (
        isRotation &&
        !dailyRotationAttendance &&
        e.scheduledStart &&
        e.scheduledEnd
      ) {
        const shiftStartMs = Date.parse(String(e.scheduledStart));
        const shiftEndMs = Date.parse(String(e.scheduledEnd));
        if (!Number.isFinite(shiftStartMs) || !Number.isFinite(shiftEndMs)) {
          return false;
        }
        const shiftEndDay = new Intl.DateTimeFormat("en-CA", {
          timeZone: timezone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date(shiftEndMs));
        const checkoutCutoffMs = localMidnightUtc(
          addDays(shiftEndDay, 1),
          timezone,
        ).getTime();
        return ts >= shiftStartMs && ts < checkoutCutoffMs;
      }
      const scheduledStartMs = Date.parse(String(e.scheduledStart || ""));
      const scheduledEndMs = Date.parse(String(e.scheduledEnd || ""));
      if (
        Number.isFinite(scheduledStartMs) &&
        Number.isFinite(scheduledEndMs)
      ) {
        // Keep source events attached to the actual shift interval. This is
        // essential for overnight ADMIN shifts whose check-in belongs to the
        // previous calendar day while the reporting day is the shift's active
        // continuation after midnight.
        const checkoutCutoffMs = scheduledEndMs + 86_400_000;
        return ts >= scheduledStartMs && ts < checkoutCutoffMs;
      }
      return ts >= dayStartMs && ts < dayEndMs;
    });
    const scheduleSnapshot = {
      scheduleType: factScheduleType,
      scheduledStart: factScheduledStart,
      scheduledEnd: factScheduledEnd,
      expectedMinutes,
      permissionMinutes,
      hourlyLeaveMinutes,
      approvedExcusedMinutes,
      timezone,
      assignment: assignmentByEmployee.get(String(e.employeeId)) || null,
      ...(splitFact
        ? {
            enterprise: {
              scheduleAssignment: splitFact.assignment,
              rawEventIds: splitFact.rawEventIds,
              correctionIds: splitFact.correctionIds,
              inputHash: splitFact.inputHash,
              unassignedEventIds: splitFact.unassignedEventIds,
              leaveRequestIds: splitFact.leaveRequestIds,
              segments: splitFact.segments,
            },
          }
        : {}),
      capturedAt: new Date().toISOString(),
    };
    statements.push(
      env.DB.prepare(
        `INSERT INTO attendance_reporting_facts (
          attendance_day,
          employee_id,
          job_number,
          employee_name,
          location_id,
          status,
          schedule_type,
          scheduled_start,
          scheduled_end,
          expected_minutes,
          check_in_at,
          check_out_at,
          worked_minutes,
          late_minutes,
          early_leave_minutes,
          overtime_minutes,
          permission_minutes,
          hourly_leave_minutes,
          approved_excused_minutes,
          open,
          exception_code,
          attendance_event_ids_json,
          request_ids_json,
          audit_ids_json,
          calculation_source,
          calculation_version,
          historical_data_quality,
          timezone,
          computed_at,
          schedule_snapshot_json,
          data_quality_reason
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        )
        ON CONFLICT(attendance_day, employee_id) DO UPDATE SET
          job_number = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.job_number ELSE excluded.job_number END,
          employee_name = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.employee_name ELSE excluded.employee_name END,
          location_id = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.location_id ELSE excluded.location_id END,
          status = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.status ELSE excluded.status END,
          schedule_type = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.schedule_type ELSE excluded.schedule_type END,
          scheduled_start = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.scheduled_start ELSE excluded.scheduled_start END,
          scheduled_end = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.scheduled_end ELSE excluded.scheduled_end END,
          expected_minutes = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.expected_minutes ELSE excluded.expected_minutes END,
          check_in_at = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.check_in_at ELSE excluded.check_in_at END,
          check_out_at = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.check_out_at ELSE excluded.check_out_at END,
          worked_minutes = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.worked_minutes ELSE excluded.worked_minutes END,
          late_minutes = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.late_minutes ELSE excluded.late_minutes END,
          early_leave_minutes = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.early_leave_minutes ELSE excluded.early_leave_minutes END,
          overtime_minutes = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.overtime_minutes ELSE excluded.overtime_minutes END,
          permission_minutes = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.permission_minutes ELSE excluded.permission_minutes END,
          hourly_leave_minutes = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.hourly_leave_minutes ELSE excluded.hourly_leave_minutes END,
          approved_excused_minutes = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.approved_excused_minutes ELSE excluded.approved_excused_minutes END,
          open = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.open ELSE excluded.open END,
          exception_code = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.exception_code ELSE excluded.exception_code END,
          attendance_event_ids_json = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.attendance_event_ids_json ELSE excluded.attendance_event_ids_json END,
          request_ids_json = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.request_ids_json ELSE excluded.request_ids_json END,
          audit_ids_json = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.audit_ids_json ELSE excluded.audit_ids_json END,
          calculation_source = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.calculation_source ELSE excluded.calculation_source END,
          calculation_version = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.calculation_version ELSE excluded.calculation_version END,
          timezone = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.timezone ELSE excluded.timezone END,
          computed_at = CASE WHEN ${preserveHigherQualityFact} THEN attendance_reporting_facts.computed_at ELSE excluded.computed_at END,
          data_quality_reason = CASE
            WHEN attendance_reporting_facts.historical_data_quality = 'exact'
              AND excluded.historical_data_quality <> 'exact'
            THEN attendance_reporting_facts.data_quality_reason
            WHEN attendance_reporting_facts.historical_data_quality = 'reconstructed'
              AND excluded.historical_data_quality = 'incomplete'
            THEN attendance_reporting_facts.data_quality_reason
            ELSE excluded.data_quality_reason
          END,
          historical_data_quality = CASE
            WHEN excluded.historical_data_quality = 'exact' THEN 'exact'
            WHEN excluded.historical_data_quality = 'reconstructed'
              AND attendance_reporting_facts.historical_data_quality = 'incomplete'
            THEN 'reconstructed'
            ELSE attendance_reporting_facts.historical_data_quality END,
          schedule_snapshot_json = CASE
            WHEN attendance_reporting_facts.historical_data_quality = 'exact'
              AND excluded.historical_data_quality = 'reconstructed'
              AND json_valid(attendance_reporting_facts.schedule_snapshot_json)
              AND json_type(attendance_reporting_facts.schedule_snapshot_json) = 'object'
            THEN json_patch(
              json_patch(
                attendance_reporting_facts.schedule_snapshot_json,
                json_object(
                  'scheduleType', json_extract(excluded.schedule_snapshot_json, '$.scheduleType'),
                  'scheduledStart', json_extract(excluded.schedule_snapshot_json, '$.scheduledStart'),
                  'scheduledEnd', json_extract(excluded.schedule_snapshot_json, '$.scheduledEnd'),
                  'expectedMinutes', json_extract(excluded.schedule_snapshot_json, '$.expectedMinutes'),
                  'permissionMinutes', json_extract(excluded.schedule_snapshot_json, '$.permissionMinutes'),
                  'hourlyLeaveMinutes', json_extract(excluded.schedule_snapshot_json, '$.hourlyLeaveMinutes'),
                  'approvedExcusedMinutes', json_extract(excluded.schedule_snapshot_json, '$.approvedExcusedMinutes'),
                  'timezone', json_extract(excluded.schedule_snapshot_json, '$.timezone'),
                  'capturedAt', json_extract(excluded.schedule_snapshot_json, '$.capturedAt'),
                  'assignment',
                  json(COALESCE(
                    CASE
                      WHEN json_type(attendance_reporting_facts.schedule_snapshot_json, '$.assignment') = 'object'
                      THEN json_extract(attendance_reporting_facts.schedule_snapshot_json, '$.assignment')
                    END,
                    CASE
                      WHEN json_type(excluded.schedule_snapshot_json, '$.assignment') = 'object'
                      THEN json_extract(excluded.schedule_snapshot_json, '$.assignment')
                    END,
                    '{}'
                  ))
                )
              ),
              CASE
                WHEN json_type(excluded.schedule_snapshot_json, '$.enterprise') = 'object'
                THEN json_object(
                  'enterprise',
                  json(json_extract(excluded.schedule_snapshot_json, '$.enterprise'))
                )
                ELSE '{}'
              END
            )
            WHEN ${preserveHigherQualityFact}
            THEN attendance_reporting_facts.schedule_snapshot_json
            ELSE excluded.schedule_snapshot_json
          END`
      ).bind(
        day,
        id,
        String(e.jobNumber || ""),
        String(e.employeeName || ""),
        assignmentByEmployee.get(String(e.employeeId))?.locationId ?? null,
        factStatus,
        factScheduleType,
        factScheduledStart,
        factScheduledEnd,
        expectedMinutes,
        checkInAt,
        checkOutAt,
        workedMinutes,
        lateMinutes,
        earlyLeaveMinutes,
        overtimeMinutes,
        permissionMinutes,
        hourlyLeaveMinutes,
        approvedExcusedMinutes,
        open,
        exceptionCode,
        json(events.map((x) => String(x.id))),
        json(requestIds),
        json(audits.map((x) => String(x.id))),
        splitFact
          ? "enterprise-attendance+raw_time_events+requests+schedule"
          : "attendance-engine+requests+schedule+daily_attendance_status",
        PROFESSIONAL_FACT_CALCULATION_VERSION,
        quality,
        timezone,
        new Date().toISOString(),
        json(scheduleSnapshot),
        splitFact
          ? "أعيد بناؤه من إسناد جدول متعدد المقاطع وأحداث الحضور الخام وتصحيحاتها"
          : qualityReason,
      ),
    );
  }
  if (statements.length) {
    const batchSize = 25;
    for (let offset = 0; offset < statements.length; offset += batchSize) {
      await env.DB.batch(statements.slice(offset, offset + batchSize));
    }
  }
  return statements.length;
}

export async function refreshProfessionalAttendanceFact(
  env: Env,
  day: string,
  actor: any,
  employeeId: string,
  configuredTimeZone?: string,
) {
  if (!DAY_RE.test(day) || !String(employeeId || "").trim()) return 0;
  try {
    return await materializeDay(
      env,
      day,
      actor,
      employeeId,
      configuredTimeZone,
    );
  } catch (error) {
    console.error("professional attendance fact refresh failed", {
      day,
      employeeId,
      error,
    });
    return 0;
  }
}

export async function refreshProfessionalAttendanceFacts(
  env: Env,
  from: string,
  to: string,
  actor: any,
  employeeId: string,
) {
  if (
    !DAY_RE.test(from) ||
    !DAY_RE.test(to) ||
    from > to ||
    !String(employeeId || "").trim()
  )
    return 0;
  const days = daysBetween(from, to);
  if (days < 1 || days > 366) return 0;
  const timezone = await getConfiguredSystemTimeZone(
    env.DB,
    env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
  );
  let written = 0;
  for (let i = 0; i < days; i += 1)
    written += await refreshProfessionalAttendanceFact(
      env,
      addDays(from, i),
      actor,
      employeeId,
      timezone,
    );
  return written;
}

export async function ensureProfessionalAttendanceFacts(
  env: Env,
  from: string,
  to: string,
  actor: any,
  employeeId?: string,
  configuredTimeZone?: string,
  evaluationTime: Date = new Date(),
) {
  if (!DAY_RE.test(from) || !DAY_RE.test(to))
    throw new Error("الفترة الزمنية غير صالحة");
  const days = daysBetween(from, to);
  if (days < 1 || days > 366)
    throw new Error("الفترة الزمنية تتجاوز الحد المسموح (366 يومًا)");
  const timezone =
    configuredTimeZone ||
    (await getConfiguredSystemTimeZone(
      env.DB,
      env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
    ));
  let written = 0;
  for (let i = 0; i < days; i += 1)
    written += await materializeDay(
      env,
      addDays(from, i),
      actor,
      employeeId,
      timezone,
      evaluationTime,
    );
  return written;
}
