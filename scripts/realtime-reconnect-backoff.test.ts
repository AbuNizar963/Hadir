import { describe, expect, it } from "bun:test";
import { getRealtimeReconnectDelay } from "../src/lib/realtimeBackoff";

describe("realtime reconnect backoff", () => {
  it("uses equal jitter for the first retry", () => {
    expect(getRealtimeReconnectDelay(0, () => 0)).toBe(500);
    expect(getRealtimeReconnectDelay(0, () => 1)).toBe(1_000);
  });

  it("doubles the retry ceiling until it reaches the configured cap", () => {
    expect(getRealtimeReconnectDelay(1, () => 0)).toBe(1_000);
    expect(getRealtimeReconnectDelay(1, () => 1)).toBe(2_000);
    expect(getRealtimeReconnectDelay(100, () => 0)).toBe(15_000);
    expect(getRealtimeReconnectDelay(100, () => 1)).toBe(30_000);
  });

  it("normalizes invalid attempts and random samples safely", () => {
    expect(getRealtimeReconnectDelay(-10, () => 0)).toBe(500);
    expect(getRealtimeReconnectDelay(Number.NaN, () => 0)).toBe(500);
    expect(getRealtimeReconnectDelay(0, () => Number.NaN)).toBe(750);
    expect(getRealtimeReconnectDelay(0, () => -1)).toBe(500);
    expect(getRealtimeReconnectDelay(0, () => 2)).toBe(1_000);
  });
});
