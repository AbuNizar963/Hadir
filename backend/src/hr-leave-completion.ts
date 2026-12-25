type CompletionDb = Pick<D1Database, "prepare" | "batch">;

type ExpiredLeave = {
  id: string;
  status: string;
};

const uid = () => crypto.randomUUID();

/**
 * Close approved leaves whose scheduled end has passed.
 *
 * The request status uses the existing terminal "returned" value because the
 * original schema CHECK constraint predates the completion lifecycle. The
 * completed_at column and immutable event distinguish normal completion from
 * an early return or a request returned to the employee for editing.
 */
export async function completeExpiredHrLeaves(
  env: { DB: CompletionDb },
  clock: Date = new Date(),
  limit = 20,
) {
  const completedAt = clock.toISOString();
  const boundedLimit = Math.max(1, Math.min(100, Math.floor(Number.isFinite(limit) ? limit : 20)));
  const rows = await env.DB.prepare(
    "SELECT id,status FROM hr_leave_requests WHERE status IN ('approved','extended') AND completed_at IS NULL AND end_at <= ? ORDER BY end_at,id LIMIT ?",
  )
    .bind(completedAt, boundedLimit)
    .all<ExpiredLeave>();

  let completed = 0;
  for (const row of rows.results || []) {
    const eventKey = `leave-completed:${row.id}`;
    const results = await env.DB.batch([
      env.DB.prepare(
        "UPDATE hr_leave_requests SET status='returned',completed_at=?,effective_end_at=COALESCE(effective_end_at,end_at),version=version+1,updated_at=? WHERE id=? AND status IN ('approved','extended') AND completed_at IS NULL AND end_at <= ?",
      ).bind(completedAt, completedAt, row.id, completedAt),
      env.DB.prepare(
        "INSERT INTO hr_leave_request_events(id,request_id,from_status,to_status,reason,actor_id,idempotency_key,created_at) SELECT ?,?,?, 'completed',?,?,?,? WHERE EXISTS (SELECT 1 FROM hr_leave_requests WHERE id=? AND completed_at=? AND status='returned') AND NOT EXISTS (SELECT 1 FROM hr_leave_request_events WHERE idempotency_key=?)",
      ).bind(
        uid(),
        row.id,
        row.status,
        "انتهت مدة الإجازة المعتمدة",
        "system:hr-leave-completion",
        eventKey,
        completedAt,
        row.id,
        completedAt,
        eventKey,
      ),
    ]);
    if (Number(results[0]?.meta?.changes || 0) > 0) completed += 1;
  }

  return { scanned: rows.results?.length || 0, completed, completedAt };
}
