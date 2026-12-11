export type CountdownUnitKey = "days" | "hours" | "minutes" | "seconds";

export type CountdownDisplayUnit = {
  key: CountdownUnitKey;
  value: number;
  label: string;
};

/**
 * Returns values and labels as a single ordered unit list so each label stays
 * directly attached to the number it describes in both RTL and LTR layouts.
 */
export function getCountdownDisplayUnits(
  remainingSeconds: number,
  showDays: boolean,
): CountdownDisplayUnit[] {
  const remaining = Math.max(0, Math.floor(remainingSeconds));
  const days = Math.floor(remaining / 86_400);
  const hours = Math.floor((remaining % 86_400) / 3_600);
  const minutes = Math.floor((remaining % 3_600) / 60);
  const seconds = remaining % 60;

  if (showDays) {
    return [
      { key: "days", value: days, label: "يوم" },
      { key: "hours", value: hours, label: "ساعة" },
      { key: "minutes", value: minutes, label: "دقيقة" },
    ];
  }

  return [
    { key: "hours", value: Math.floor(remaining / 3_600), label: "ساعة" },
    { key: "minutes", value: minutes, label: "دقيقة" },
    { key: "seconds", value: seconds, label: "ثانية" },
  ];
}
