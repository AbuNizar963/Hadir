export type AttendanceDisplayStatus =
  | "PRESENT"
  | "CHECKOUT_ON_TIME"
  | "SCHEDULED_CHECKOUT"
  | "LATE"
  | "EARLY_LEAVE"
  | "ABSENT"
  | "MISSING_CHECKOUT"
  | "LEAVE"
  | "PERMISSION"
  | "ESCAPED"
  | "REST"
  | "NOT_STARTED"
  | "HOLIDAY"
  | "INVALID";

export type AttendanceStatusLike = {
  status: string;
  exceptionCode?: string | null;
  checkOutAt?: string | null;
  checkOutOrigin?: "ACTUAL" | "SCHEDULED_OR_DERIVED" | null;
  earlyLeaveMinutes?: number | null;
  overtimeMinutes?: number | null;
};

export type AttendanceStatusColor = {
  background: string;
  foreground: string;
  border: string;
};

/**
 * Shared semantic palette for every attendance report surface.
 * Scheduled checkout is indigo, deliberately distinct from green presence and
 * the blue employee-recorded checkout.
 */
export const ATTENDANCE_STATUS_COLORS: Record<
  AttendanceDisplayStatus,
  AttendanceStatusColor
> = {
  PRESENT: {
    background: "#dcfce7",
    foreground: "#166534",
    border: "#16a34a",
  },
  CHECKOUT_ON_TIME: {
    background: "#dbeafe",
    foreground: "#1d4ed8",
    border: "#3b82f6",
  },
  SCHEDULED_CHECKOUT: {
    background: "#e0e7ff",
    foreground: "#3730a3",
    border: "#6366f1",
  },
  LATE: {
    background: "#fef3c7",
    foreground: "#92400e",
    border: "#d97706",
  },
  EARLY_LEAVE: {
    background: "#ffedd5",
    foreground: "#9a3412",
    border: "#ea580c",
  },
  ABSENT: {
    background: "#fee2e2",
    foreground: "#991b1b",
    border: "#dc2626",
  },
  MISSING_CHECKOUT: {
    background: "#fee2e2",
    foreground: "#991b1b",
    border: "#b91c1c",
  },
  LEAVE: {
    background: "#dbeafe",
    foreground: "#1e40af",
    border: "#2563eb",
  },
  PERMISSION: {
    background: "#e0f2fe",
    foreground: "#075985",
    border: "#0284c7",
  },
  ESCAPED: {
    background: "#7f1d1d",
    foreground: "#ffffff",
    border: "#7f1d1d",
  },
  REST: {
    background: "#f1f5f9",
    foreground: "#475569",
    border: "#64748b",
  },
  NOT_STARTED: {
    background: "#f8fafc",
    foreground: "#64748b",
    border: "#94a3b8",
  },
  HOLIDAY: {
    background: "#f3e8ff",
    foreground: "#6b21a8",
    border: "#9333ea",
  },
  INVALID: {
    background: "#e2e8f0",
    foreground: "#334155",
    border: "#64748b",
  },
};

export function getAttendanceDisplayStatus(
  row: AttendanceStatusLike,
): AttendanceDisplayStatus {
  const exceptionCode = String(row.exceptionCode || "").trim().toUpperCase();
  const baseStatus = String(row.status || "INVALID").trim().toUpperCase();

  if (exceptionCode === "MISSING_CHECKOUT") return "MISSING_CHECKOUT";
  if (exceptionCode === "EARLY_LEAVE" || Number(row.earlyLeaveMinutes || 0) > 0)
    return "EARLY_LEAVE";
  if (row.checkOutAt && row.checkOutOrigin === "SCHEDULED_OR_DERIVED")
    return "SCHEDULED_CHECKOUT";
  if (
    row.checkOutAt &&
    row.checkOutOrigin === "ACTUAL" &&
    Number(row.overtimeMinutes || 0) <= 0
  )
    return "CHECKOUT_ON_TIME";

  return Object.prototype.hasOwnProperty.call(
    ATTENDANCE_STATUS_COLORS,
    baseStatus,
  )
    ? (baseStatus as AttendanceDisplayStatus)
    : "INVALID";
}

function attendanceStatusCssVariable(status: string): string {
  const normalized = Object.prototype.hasOwnProperty.call(
    ATTENDANCE_STATUS_COLORS,
    status,
  )
    ? status
    : "INVALID";
  return `var(--attendance-status-${normalized.toLowerCase().replace(/_/g, "-")})`;
}

export function getAttendanceStatusStyle(status: string) {
  // Theme-aware semantic accent for text/icons only; status surfaces remain
  // neutral in both themes.
  return {
    color: attendanceStatusCssVariable(status),
  };
}

export function getAttendanceStatusForegroundMap(): Record<string, string> {
  return Object.fromEntries(
    Object.keys(ATTENDANCE_STATUS_COLORS).map((status) => [
      status,
      attendanceStatusCssVariable(status),
    ]),
  );
}

export function buildAttendanceStatusPrintCss(): string {
  return Object.entries(ATTENDANCE_STATUS_COLORS)
    .map(([status, colors]) => {
      const slug = status.toLowerCase().replace(/_/g, "-");
      return `.global-attendance-print-status-${slug} {
        background: ${colors.background} !important;
        color: ${colors.foreground} !important;
        border-color: ${colors.border} !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }`;
    })
    .join("\n");
}
