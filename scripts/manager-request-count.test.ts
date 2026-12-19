import { describe, expect, it } from "bun:test";
import { countPendingManagerRequests } from "../src/lib/manager-request-count-core";

describe("manager pending request count", () => {
  it("counts pending requests independently from notification state", () => {
    const count = countPendingManagerRequests({
      legacyRequests: [
        { id: "leave-1", type: "leave", status: "pending" },
        { id: "permission-1", type: "permission", status: "pending" },
      ],
      deviceRebindRequests: [],
      hrLeaveRequests: [],
    });

    expect(count).toBe(2);
  });

  it("counts pending requests from all three manager request sources", () => {
    const count = countPendingManagerRequests({
      legacyRequests: [{ id: "legacy-1", status: "pending" }],
      deviceRebindRequests: [{ id: "device-1", status: "pending" }],
      hrLeaveRequests: [{ id: "hr-1", status: "pending" }],
    });

    expect(count).toBe(3);
  });

  it("does not count approved, rejected, completed, or returned requests", () => {
    const count = countPendingManagerRequests({
      legacyRequests: [
        { id: "approved", status: "approved" },
        { id: "rejected", status: "rejected" },
      ],
      deviceRebindRequests: [{ id: "completed-device", status: "approved" }],
      hrLeaveRequests: [
        { id: "completed", status: "pending", completed_at: "2026-12-17T10:00:00Z" },
        { id: "returned", status: "returned" },
        { id: "approved-hr", status: "approved" },
      ],
    });

    expect(count).toBe(0);
  });

  it("treats a device rebind row without a status as pending, matching the requests page", () => {
    expect(
      countPendingManagerRequests({
        deviceRebindRequests: [{ id: "device-default" }],
      }),
    ).toBe(1);
  });

  it("deduplicates repeated rows and ignores malformed or unidentified rows", () => {
    const count = countPendingManagerRequests({
      legacyRequests: [
        { id: "same", type: "leave", status: "pending" },
        { id: "same", type: "leave", status: "pending" },
        { type: "leave", status: "pending" },
        null,
        "invalid",
      ],
      deviceRebindRequests: [],
      hrLeaveRequests: [],
    });

    expect(count).toBe(1);
  });
});
