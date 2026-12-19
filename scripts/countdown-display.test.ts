import { describe, expect, test } from "bun:test";
import { getCountdownDisplayUnits } from "../src/lib/countdownDisplay";

describe("getCountdownDisplayUnits", () => {
  test("keeps days attached to the day label before hours and minutes", () => {
    const units = getCountdownDisplayUnits(2 * 86_400 + 3 * 3_600 + 4 * 60 + 59, true);

    expect(units).toEqual([
      { key: "days", value: 2, label: "يوم" },
      { key: "hours", value: 3, label: "ساعة" },
      { key: "minutes", value: 4, label: "دقيقة" },
    ]);
  });

  test("shows hours, minutes, and seconds when day mode is off", () => {
    const units = getCountdownDisplayUnits(3_661, false);

    expect(units).toEqual([
      { key: "hours", value: 1, label: "ساعة" },
      { key: "minutes", value: 1, label: "دقيقة" },
      { key: "seconds", value: 1, label: "ثانية" },
    ]);
  });

  test("does not return negative units", () => {
    expect(getCountdownDisplayUnits(-1, true).map((unit) => unit.value)).toEqual([
      0,
      0,
      0,
    ]);
  });
});
