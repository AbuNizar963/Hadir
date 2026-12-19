import { describe, expect, it } from "bun:test";
import { canSyncDailyRosterEmployees } from "../src/lib/dailyRosterSyncSafety";

const baseInput = {
  selectedSpecialties: ["النجدة"],
  savedEmployeesBySpecialty: { "النجدة": ["employee-1"] },
  employees: [{ id: "employee-1" }],
};

describe("canSyncDailyRosterEmployees", () => {
  it("blocks synchronization while the employee directory is loading", () => {
    expect(canSyncDailyRosterEmployees({
      ...baseInput,
      status: "loading",
    })).toBe(false);
  });

  it("blocks synchronization when loading the employee directory fails", () => {
    expect(canSyncDailyRosterEmployees({
      ...baseInput,
      status: "error",
    })).toBe(false);
  });

  it("blocks synchronization when the API returns an empty directory for saved employees", () => {
    expect(canSyncDailyRosterEmployees({
      ...baseInput,
      status: "loaded",
      employees: [],
    })).toBe(false);
  });

  it("blocks synchronization when the API returns only part of the saved employees", () => {
    expect(canSyncDailyRosterEmployees({
      ...baseInput,
      status: "loaded",
      employees: [{ id: "another-employee" }],
    })).toBe(false);
  });

  it("allows synchronization after every saved employee has been resolved", () => {
    expect(canSyncDailyRosterEmployees({
      ...baseInput,
      status: "loaded",
      employees: [{ id: "employee-1" }, { id: "employee-2" }],
    })).toBe(true);
  });

  it("allows an intentionally empty saved selection after a successful load", () => {
    expect(canSyncDailyRosterEmployees({
      ...baseInput,
      status: "loaded",
      savedEmployeesBySpecialty: { "النجدة": [] },
      employees: [],
    })).toBe(true);
  });
});
