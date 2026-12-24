import { describe, expect, it } from "bun:test";
import { createSingleFlightRequest } from "../src/lib/employeeProfileRequest";

describe("employee profile in-flight request", () => {
  it("deduplicates concurrent requests but fetches fresh data after completion", async () => {
    const requestProfile = createSingleFlightRequest<number>();
    let resolveFirst!: (value: number) => void;
    let calls = 0;
    const request = () => {
      calls += 1;
      if (calls === 1) {
        return new Promise<number>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(calls);
    };

    const first = requestProfile("employee-session", request);
    const concurrent = requestProfile("employee-session", request);
    expect(concurrent).toBe(first);
    expect(calls).toBe(0);

    await Promise.resolve();
    expect(calls).toBe(1);
    resolveFirst(1);
    await expect(first).resolves.toBe(1);

    await expect(requestProfile("employee-session", request)).resolves.toBe(2);
    expect(calls).toBe(2);
  });

  it("does not let an older session request clear a newer session request", async () => {
    const requestProfile = createSingleFlightRequest<number>();
    let resolveOld!: (value: number) => void;
    let resolveNew!: (value: number) => void;
    const oldRequest = requestProfile(
      "old-session",
      () =>
        new Promise<number>((resolve) => {
          resolveOld = resolve;
        }),
    );
    const newRequest = requestProfile(
      "new-session",
      () =>
        new Promise<number>((resolve) => {
          resolveNew = resolve;
        }),
    );

    await Promise.resolve();
    resolveOld(1);
    await expect(oldRequest).resolves.toBe(1);

    const concurrentNew = requestProfile("new-session", () => Promise.resolve(3));
    expect(concurrentNew).toBe(newRequest);

    resolveNew(2);
    await expect(newRequest).resolves.toBe(2);
    await expect(requestProfile("new-session", () => Promise.resolve(3))).resolves.toBe(3);
  });

  it("clears a rejected request so the next refresh can retry", async () => {
    const requestProfile = createSingleFlightRequest<number>();
    await expect(
      requestProfile("employee-session", () => Promise.reject(new Error("network"))),
    ).rejects.toThrow("network");
    await expect(
      requestProfile("employee-session", () => Promise.resolve(7)),
    ).resolves.toBe(7);
  });
});
