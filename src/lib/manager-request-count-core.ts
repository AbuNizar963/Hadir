export interface ManagerRequestCountSources {
  legacyRequests?: unknown[];
  deviceRebindRequests?: unknown[];
  hrLeaveRequests?: unknown[];
}

type RequestRow = Record<string, unknown>;

function rows(value: unknown): RequestRow[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is RequestRow =>
          item !== null && typeof item === "object" && !Array.isArray(item),
      )
    : [];
}

function normalizedHrLeaveStatus(row: RequestRow): string {
  if (row.completed_at) return "completed";

  const status = String(row.status || "pending");
  if (status === "returned") {
    return row.actual_return_at ? "returned-early" : "returned-for-edit";
  }

  return status;
}

export function countPendingManagerRequests(
  sources: ManagerRequestCountSources,
): number {
  const pending = new Set<string>();

  const addPending = (
    source: unknown,
    fallbackType: string,
    statusOf: (row: RequestRow) => string = (row) =>
      String(row.status || ""),
  ) => {
    for (const row of rows(source)) {
      const id = String(row.id ?? "").trim();
      const status = statusOf(row);
      if (!id || status !== "pending") continue;

      const type = String(row.type ?? row.requestType ?? fallbackType);
      pending.add(`${type}:${id}`);
    }
  };

  addPending(sources.legacyRequests, "request");
  addPending(
    sources.deviceRebindRequests,
    "device-rebind",
    (row) => String(row.status ?? "pending"),
  );
  addPending(
    sources.hrLeaveRequests,
    "hr-leave",
    normalizedHrLeaveStatus,
  );

  return pending.size;
}
