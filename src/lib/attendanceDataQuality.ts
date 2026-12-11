export type AttendanceDataQualityRow = {
  historicalDataQuality?: string | null;
};

export type AttendanceDataQualitySummary = {
  total: number;
  exact: number;
  reconstructed: number;
  incomplete: number;
  unknown: number;
  needsReview: boolean;
};

export function getAttendanceDataQualityLabel(value: unknown): string {
  switch (String(value || "").trim().toLowerCase()) {
    case "exact":
      return "دقيق";
    case "reconstructed":
      return "معاد بناؤه";
    case "incomplete":
      return "غير مكتمل";
    default:
      return "غير مصنف";
  }
}

export function summarizeAttendanceDataQuality(
  rows: AttendanceDataQualityRow[],
): AttendanceDataQualitySummary {
  const summary: AttendanceDataQualitySummary = {
    total: rows.length,
    exact: 0,
    reconstructed: 0,
    incomplete: 0,
    unknown: 0,
    needsReview: false,
  };

  for (const row of rows) {
    const quality = String(row.historicalDataQuality || "")
      .trim()
      .toLowerCase();
    if (quality === "exact") summary.exact += 1;
    else if (quality === "reconstructed") summary.reconstructed += 1;
    else if (quality === "incomplete") summary.incomplete += 1;
    else summary.unknown += 1;
  }

  summary.needsReview =
    summary.reconstructed + summary.incomplete + summary.unknown > 0;
  return summary;
}
