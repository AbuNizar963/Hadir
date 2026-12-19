import { describe, expect, it } from "bun:test";
import {
  listPendingAttendanceAttempts,
  removePendingAttendanceAttempt,
  savePendingAttendanceAttempt,
  updatePendingAttendanceAttempt,
  isAttendanceReplayOwner,
  pruneCompletedAttendanceAttempts,
  type PendingAttendanceStorage,
} from "../src/lib/attendancePendingStore";

class MemoryStorage implements PendingAttendanceStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.values.set(key, value);
  }

  removeItem(key: string) {
    this.values.delete(key);
  }

  raw(key: string) {
    return this.getItem(key);
  }
}

const attempt = (challengeId: string) => ({
  challengeId,
  type: "check-in" as const,
  deviceId: "device-1",
  createdAt: "2026-12-05T00:00:00.000Z",
});

describe("durable attendance replay store", () => {
  it("only replays a queue for the currently authenticated employee", () => {
    expect(isAttendanceReplayOwner("employee-1", "employee-1")).toBe(true);
    expect(isAttendanceReplayOwner(" employee-1 ", "employee-1")).toBe(true);
    expect(isAttendanceReplayOwner("employee-1", "employee-2")).toBe(false);
    expect(isAttendanceReplayOwner("employee-1", null)).toBe(false);
    expect(isAttendanceReplayOwner("", "employee-1")).toBe(false);
  });

  it("persists only the challenge reference and non-location metadata", () => {
    const storage = new MemoryStorage();

    expect(
      savePendingAttendanceAttempt("employee-1", attempt("challenge-1"), storage),
    ).toBe(true);

    const stored = storage.raw("hadir.attendance.pending.v1:employee-1") || "";
    expect(stored).toContain("challenge-1");
    expect(stored).not.toContain("qrCode");
    expect(stored).not.toContain('"lat"');
    expect(stored).not.toContain('"lng"');
    expect(listPendingAttendanceAttempts("employee-1", storage)).toEqual([
      { ...attempt("challenge-1"), status: "pending" },
    ]);
  });

  it("strips unexpected location and QR fields from stored entries", () => {
    const storage = new MemoryStorage();
    storage.setItem(
      "hadir.attendance.pending.v1:employee-1",
      JSON.stringify([
        {
          ...attempt("challenge-1"),
          status: "pending",
          lat: 33.5,
          lng: 36.2,
          qrCode: "must-not-be-exposed",
        },
      ]),
    );

    expect(listPendingAttendanceAttempts("employee-1", storage)).toEqual([
      { ...attempt("challenge-1"), status: "pending" },
    ]);
  });

  it("keeps employee queues isolated and deduplicates a challenge id", () => {
    const storage = new MemoryStorage();

    savePendingAttendanceAttempt("employee-1", attempt("challenge-1"), storage);
    savePendingAttendanceAttempt("employee-1", attempt("challenge-1"), storage);
    savePendingAttendanceAttempt("employee-2", attempt("challenge-2"), storage);

    expect(listPendingAttendanceAttempts("employee-1", storage)).toHaveLength(1);
    expect(listPendingAttendanceAttempts("employee-2", storage)).toHaveLength(1);
  });

  it("retains expired attempts for explicit attention and removes confirmed attempts", () => {
    const storage = new MemoryStorage();
    savePendingAttendanceAttempt("employee-1", attempt("challenge-1"), storage);

    expect(
      updatePendingAttendanceAttempt(
        "employee-1",
        "challenge-1",
        "expired",
        storage,
      ),
    ).toBe(true);
    expect(listPendingAttendanceAttempts("employee-1", storage)[0]?.status).toBe(
      "expired",
    );

    expect(
      removePendingAttendanceAttempt("employee-1", "challenge-1", storage),
    ).toBe(true);
    expect(listPendingAttendanceAttempts("employee-1", storage)).toEqual([]);
  });

  it("does not overwrite pending attempts when the bounded queue is full", () => {
    const storage = new MemoryStorage();
    for (let index = 0; index < 20; index += 1) {
      expect(
        savePendingAttendanceAttempt(
          "employee-1",
          attempt(`challenge-${index}`),
          storage,
        ),
      ).toBe(true);
    }

    expect(
      savePendingAttendanceAttempt(
        "employee-1",
        attempt("challenge-overflow"),
        storage,
      ),
    ).toBe(false);
    expect(listPendingAttendanceAttempts("employee-1", storage)).toHaveLength(20);
  });

  it("prunes old resolved attempts but never drops unresolved pending attempts", () => {
    const storage = new MemoryStorage();
    const now = Date.parse("2026-12-17T00:00:00.000Z");
    storage.setItem(
      "hadir.attendance.pending.v1:employee-1",
      JSON.stringify([
        { ...attempt("old-expired"), createdAt: "2026-10-01T00:00:00.000Z", status: "expired" },
        { ...attempt("old-review"), createdAt: "2026-10-01T00:00:00.000Z", status: "needs-review" },
        { ...attempt("old-pending"), createdAt: "2026-10-01T00:00:00.000Z", status: "pending" },
        { ...attempt("recent-expired"), createdAt: "2026-12-01T00:00:00.000Z", status: "expired" },
      ]),
    );

    expect(pruneCompletedAttendanceAttempts("employee-1", storage, now)).toBe(2);
    expect(listPendingAttendanceAttempts("employee-1", storage)).toEqual([
      { ...attempt("old-pending"), createdAt: "2026-10-01T00:00:00.000Z", status: "pending" },
      { ...attempt("recent-expired"), createdAt: "2026-12-01T00:00:00.000Z", status: "expired" },
    ]);
  });

  it("recovers safely from malformed browser storage", () => {
    const storage = new MemoryStorage();
    storage.setItem("hadir.attendance.pending.v1:employee-1", "{not-json");

    expect(listPendingAttendanceAttempts("employee-1", storage)).toEqual([]);
    expect(
      savePendingAttendanceAttempt("employee-1", attempt("challenge-1"), storage),
    ).toBe(true);
    expect(listPendingAttendanceAttempts("employee-1", storage)).toHaveLength(1);
  });
});
