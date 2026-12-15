import { describe, expect, it } from "bun:test";
import {
  clearCloudDataCache,
  CLOUD_DATA_CACHE_MAX_AGE_MS,
  migrateLegacyCloudDataCache,
  readCloudDataCache,
  saveCloudDataCache,
  type CloudDataCacheSnapshot,
  type CloudDataCacheStorage,
} from "../src/lib/cloudDataCache";

class MemoryStorage implements CloudDataCacheStorage {
  private values = new Map<string, string>();

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.values.set(key, value);
  }

  removeItem(key: string) {
    this.values.delete(key);
  }

  seed(key: string, value: string) {
    this.values.set(key, value);
  }

  has(key: string) {
    return this.values.has(key);
  }
}

describe("scoped cloud data cache", () => {
  const scopeId = "opaque-manager-cache-1";
  const cachedAt = new Date("2026-12-15T10:00:00.000Z");
  const snapshot: CloudDataCacheSnapshot = {
    scopeId,
    cachedAt: cachedAt.toISOString(),
    attendance: [
      {
        id: "attendance-1",
        employeeId: "employee-1",
        jobNumber: "9001",
        employeeName: "موظف اختبار",
        type: "check-in",
        timestamp: cachedAt.toISOString(),
        lat: 0,
        lng: 0,
        distanceMeters: 0,
        deviceId: "test-device",
        ip: "127.0.0.1",
        qrCode: "test-qr",
      },
    ],
    requests: [
      {
        id: "request-1",
        employeeId: "employee-1",
        employeeName: "موظف اختبار",
        jobNumber: "9001",
        type: "permission",
        status: "pending",
        createdAt: cachedAt.toISOString(),
      },
    ],
    audit: [
      {
        id: "audit-1",
        employeeId: "employee-1",
        jobNumber: "9001",
        actorName: "موظف اختبار",
        action: "check-in",
        result: "success",
        timestamp: cachedAt.toISOString(),
        deviceId: "test-device",
        ip: "127.0.0.1",
      },
    ],
  };

  function seedEnvelope(storage: MemoryStorage, data: Record<string, unknown>) {
    storage.seed(
      "hadir.cloud-data-cache.v2",
      JSON.stringify({
        schemaVersion: 2,
        scopeId,
        cachedAt: cachedAt.toISOString(),
        ...data,
      }),
    );
  }

  it("migrates a valid legacy account-scoped cache to an opaque scope", () => {
    const storage = new MemoryStorage();
    storage.seed(
      "hadir.cloud-data-cache.v1",
      JSON.stringify({
        schemaVersion: 1,
        accountId: "legacy-manager-1",
        cachedAt: cachedAt.toISOString(),
        attendance: snapshot.attendance,
        requests: snapshot.requests,
        audit: snapshot.audit,
      }),
    );

    expect(
      migrateLegacyCloudDataCache(
        "legacy-manager-1",
        scopeId,
        storage,
        new Date("2026-12-15T10:05:00.000Z"),
      ),
    ).toBe(true);
    expect(
      readCloudDataCache(scopeId, storage, new Date("2026-12-15T10:05:00.000Z")),
    ).toEqual(snapshot);
    expect(storage.has("hadir.cloud-data-cache.v1")).toBe(false);

    const migrated = JSON.parse(storage.getItem("hadir.cloud-data-cache.v2") || "{}");
    expect(migrated.scopeId).toBe(scopeId);
    expect("accountId" in migrated).toBe(false);
  });

  it("round-trips one complete snapshot for its owning manager", () => {
    const storage = new MemoryStorage();

    expect(saveCloudDataCache(snapshot, storage)).toBe(true);
    expect(
      readCloudDataCache(scopeId, storage, new Date("2026-12-15T10:05:00.000Z")),
    ).toEqual(snapshot);
  });

  it("does not expose one manager's cache to another manager", () => {
    const storage = new MemoryStorage();

    saveCloudDataCache(snapshot, storage);

    expect(
      readCloudDataCache("opaque-manager-cache-2", storage, new Date("2026-12-15T10:05:00.000Z")),
    ).toBeNull();
  });

  it("rejects cache data older than the freshness window", () => {
    const storage = new MemoryStorage();

    saveCloudDataCache(snapshot, storage);

    expect(
      readCloudDataCache(
        accountId,
        storage,
        new Date(cachedAt.getTime() + CLOUD_DATA_CACHE_MAX_AGE_MS + 1),
      ),
    ).toBeNull();
  });

  it("rejects timestamps too far in the future", () => {
    const storage = new MemoryStorage();

    saveCloudDataCache(
      { ...snapshot, cachedAt: "2026-12-15T11:00:00.000Z" },
      storage,
    );

    expect(readCloudDataCache(scopeId, storage, cachedAt)).toBeNull();
  });

  it("rejects malformed or partial cache envelopes", () => {
    const storage = new MemoryStorage();

    storage.seed("hadir.cloud-data-cache.v2", "{not-json");
    expect(readCloudDataCache(scopeId, storage, cachedAt)).toBeNull();

    seedEnvelope(storage, {
      attendance: [],
      requests: [],
    });
    expect(readCloudDataCache(scopeId, storage, cachedAt)).toBeNull();
  });

  it("rejects object-shaped rows that do not match the record schemas", () => {
    const storage = new MemoryStorage();

    seedEnvelope(storage, {
      attendance: [{}],
      requests: snapshot.requests,
      audit: snapshot.audit,
    });
    expect(readCloudDataCache(scopeId, storage, cachedAt)).toBeNull();

    seedEnvelope(storage, {
      attendance: snapshot.attendance,
      requests: [{ ...snapshot.requests[0], status: "unknown" }],
      audit: snapshot.audit,
    });
    expect(readCloudDataCache(scopeId, storage, cachedAt)).toBeNull();

    seedEnvelope(storage, {
      attendance: snapshot.attendance,
      requests: snapshot.requests,
      audit: [{ ...snapshot.audit[0], action: "privilege-escalation" }],
    });
    expect(readCloudDataCache(scopeId, storage, cachedAt)).toBeNull();
  });

  it("rejects invalid numeric fields and refuses to persist invalid snapshots", () => {
    const storage = new MemoryStorage();

    seedEnvelope(storage, {
      attendance: [{ ...snapshot.attendance[0], lat: "not-a-number" }],
      requests: snapshot.requests,
      audit: snapshot.audit,
    });
    expect(readCloudDataCache(scopeId, storage, cachedAt)).toBeNull();

    const invalidSnapshot = {
      ...snapshot,
      audit: [{}],
    } as unknown as CloudDataCacheSnapshot;
    const invalidSaveStorage = new MemoryStorage();

    expect(saveCloudDataCache(invalidSnapshot, invalidSaveStorage)).toBe(false);
    expect(invalidSaveStorage.has("hadir.cloud-data-cache.v2")).toBe(false);
  });

  it("rejects malformed envelope identity and timestamp values without throwing", () => {
    const storage = new MemoryStorage();
    const malformedIdentity = {
      ...snapshot,
      scopeId: 42,
    } as unknown as CloudDataCacheSnapshot;
    const malformedTimestamp = {
      ...snapshot,
      cachedAt: null,
    } as unknown as CloudDataCacheSnapshot;

    expect(saveCloudDataCache(malformedIdentity, storage)).toBe(false);
    expect(saveCloudDataCache(malformedTimestamp, storage)).toBe(false);
    expect(storage.has("hadir.cloud-data-cache.v1")).toBe(false);
    expect(storage.has("hadir.cloud-data-cache.v2")).toBe(false);
  });

  it("clears current and legacy cache keys without throwing", () => {
    const storage = new MemoryStorage();

    storage.seed("hadir.cloud-data-cache.v1", "legacy-cache");
    storage.seed("hadir.cloud-data-cache.v2", "cache");
    storage.seed("hadir.attendance", "[]");
    storage.seed("hadir.requests", "[]");
    storage.seed("hadir.audit", "[]");

    clearCloudDataCache(storage);

    expect(storage.has("hadir.cloud-data-cache.v1")).toBe(false);
    expect(storage.has("hadir.attendance")).toBe(false);
    expect(storage.has("hadir.requests")).toBe(false);
    expect(storage.has("hadir.audit")).toBe(false);
  });
});
