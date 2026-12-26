import {
  enqueueNotificationOnce,
  getNotificationRecipients,
  getNotificationRule,
  type NotificationRole,
} from "./notification-settings-api";
import { dailyRosterApprovalDeadline, dailyRosterEmployeeIds, dailyRosterSnapshot } from "./daily-roster-approval";
import {
  createEvaluationReadCache,
  evaluateEmployee,
  preloadEvaluationLifecycleEvents,
  preloadEvaluationScheduleAssignments,
  preloadEvaluationTimeEvents,
  preloadEvaluationLeaveData,
  preloadEvaluationEmployeeRows,
  systemTimeZone,
} from "./enterprise/service";
import { addDays, dayKey } from "./enterprise/time";

export type NotificationAutomationEnv = { DB: D1Database; APP_TIMEZONE?: string };
type Env = NotificationAutomationEnv;

type NotificationAutomationErrorDetails = {
  name: string;
  message: string;
  code?: string;
  cause?: {
    name: string;
    message: string;
    code?: string;
  };
};

function errorField(value: unknown): string | undefined {
  if (typeof value === "string") return value.slice(0, 500);
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

export function notificationAutomationErrorDetails(
  error: unknown,
): NotificationAutomationErrorDetails {
  const value =
    error && typeof error === "object"
      ? (error as Record<string, unknown>)
      : null;
  const causeValue =
    value?.cause && typeof value.cause === "object"
      ? (value.cause as Record<string, unknown>)
      : null;
  const message =
    errorField(value?.message) ||
    (typeof error === "string" ? errorField(error) : undefined) ||
    "No error message exposed";
  const causeMessage = errorField(causeValue?.message);

  return {
    name:
      errorField(value?.name) ||
      (error instanceof Error ? error.name : "UnknownError"),
    message,
    ...(errorField(value?.code)
      ? { code: errorField(value?.code) }
      : {}),
    ...(causeValue
      ? {
          cause: {
            name:
              errorField(causeValue.name) ||
              (value?.cause instanceof Error
                ? value.cause.name
                : "UnknownError"),
            message: causeMessage || "No cause message exposed",
            ...(errorField(causeValue.code)
              ? { code: errorField(causeValue.code) }
              : {}),
          },
        }
      : {}),
  };
}

async function mapLimit<T>(
  values: T[],
  limit: number,
  worker: (value: T) => Promise<void>,
): Promise<boolean> {
  let cursor = 0;
  let completed = true;
  const runners = Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (cursor < values.length) {
      const index = cursor++;
      try {
        await worker(values[index]);
      } catch (error) {
        completed = false;
        console.error(
          "[notification-automation:item-failed]",
          JSON.stringify(notificationAutomationErrorDetails(error)),
        );
      }
    }
  });
  await Promise.all(runners);
  return completed;
}

async function notifyEmployeeAndManagers(
  env: Env,
  input: {
    eventKey: "missing_checkout" | "employee_absence";
    dedupeKey: string;
    employeeId: string;
    employeeBody: string;
    title: string;
    body: string;
    url: string;
  },
) {
  const rule = await getNotificationRule(env.DB, input.eventKey);
  if (!rule?.enabled) return;
  if (rule.recipients.includes("employee")) {
    await enqueueNotificationOnce(env.DB, {
      eventKey: input.eventKey,
      dedupeKey: input.dedupeKey,
      recipientId: input.employeeId,
      recipientRole: "employee",
      rule,
      payload: {
        title: input.title,
        body: input.employeeBody,
        url: input.url,
        type: input.eventKey,
      },
      severity: "warning",
    });
  }
  const recipients = await getNotificationRecipients(
    env.DB,
    input.employeeId,
    rule.recipients,
  );
  for (const recipient of recipients) {
    await enqueueNotificationOnce(env.DB, {
      eventKey: input.eventKey,
      dedupeKey: input.dedupeKey,
      recipientId: recipient.id,
      recipientRole: recipient.role,
      rule,
      payload: {
        title: input.title,
        body: input.body,
        url: "/manager",
        type: input.eventKey,
      },
      severity: "warning",
    });
  }
}

const SHIFT_NOTIFICATION_BATCH_SIZE = 15;
const SHIFT_NOTIFICATION_CURSOR_KEY = "notification_automation.shift_employee_cursor";
const SHIFT_NOTIFICATION_LEASE_KEY = "notification_automation.shift_lease";
const SHIFT_NOTIFICATION_LEASE_MS = 2 * 60 * 1000;

async function acquireShiftNotificationLease(
  env: Env,
  now: Date,
): Promise<string | null> {
  const token = crypto.randomUUID();
  const value = JSON.stringify({
    token,
    expiresAt: now.getTime() + SHIFT_NOTIFICATION_LEASE_MS,
  });
  const acquired = await env.DB
    .prepare(
      `INSERT INTO settings(key,value) VALUES(?,?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value
       WHERE CASE WHEN json_valid(settings.value)
         THEN COALESCE(CAST(json_extract(settings.value,'$.expiresAt') AS INTEGER),0)
         ELSE 0 END <= ?
       RETURNING value`,
    )
    .bind(SHIFT_NOTIFICATION_LEASE_KEY, value, now.getTime())
    .first<{ value: string }>();
  return acquired?.value === value ? token : null;
}

async function releaseShiftNotificationLease(
  env: Env,
  token: string,
): Promise<void> {
  await env.DB
    .prepare(
      `UPDATE settings
          SET value=?
        WHERE key=? AND json_valid(value)
          AND json_extract(value,'$.token')=?`,
    )
    .bind(JSON.stringify({ token, expiresAt: 0 }), SHIFT_NOTIFICATION_LEASE_KEY, token)
    .run();
}

export async function getEmployeeShiftBatch(
  env: Env,
  today: string,
  tomorrow: string,
): Promise<Array<{ id: string; name: string }>> {
  const cursorRow = await env.DB
    .prepare("SELECT value FROM settings WHERE key=? LIMIT 1")
    .bind(SHIFT_NOTIFICATION_CURSOR_KEY)
    .first<{ value: string }>();
  const cursor = String(cursorRow?.value || "");

  const selectBatch = (afterId: string) =>
    env.DB
      .prepare(
        `SELECT DISTINCT e.id,e.name
           FROM employees e
           LEFT JOIN schedule_assignments s
             ON s.employee_id=e.id
            AND s.effective_from<=?
            AND (s.effective_to IS NULL OR s.effective_to>=?)
          WHERE e.status='active'
            AND (s.id IS NOT NULL OR (e.work_start_time IS NOT NULL AND e.work_end_time IS NOT NULL))
            AND (?='' OR e.id>?)
          ORDER BY e.id
          LIMIT ?`,
      )
      .bind(tomorrow, today, afterId, afterId, SHIFT_NOTIFICATION_BATCH_SIZE)
      .all<{ id: string; name: string }>();

  let rows = await selectBatch(cursor);
  let employees = rows.results || [];
  if (!employees.length && cursor) {
    rows = await selectBatch("");
    employees = rows.results || [];
  }

  return employees;
}

export async function saveEmployeeShiftCursor(
  env: Env,
  employees: Array<{ id: string; name: string }>,
): Promise<void> {
  if (!employees.length) return;
  const lastEmployeeId = String(employees[employees.length - 1].id);
  await env.DB
    .prepare(
      "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    )
    .bind(SHIFT_NOTIFICATION_CURSOR_KEY, lastEmployeeId)
    .run();
}

async function processEmployeeShifts(env: Env, now: Date): Promise<number> {
  const timeZone = await systemTimeZone(env);
  const today = dayKey(now, timeZone);
  const tomorrow = addDays(today, 1);
  const employees = await getEmployeeShiftBatch(env, today, tomorrow);
  const rules = await Promise.all([
    getNotificationRule(env.DB, "shift_reminder"),
    getNotificationRule(env.DB, "missing_checkout"),
    getNotificationRule(env.DB, "employee_absence"),
  ]);
  const [reminderRule, checkoutRule, absenceRule] = rules;
  let sent = 0;
  // These reads are invariant for this scheduler tick. Share their promises
  // across employees without caching employee-specific attendance or policy data.
  const evaluationReadCache = createEvaluationReadCache();
  const batchEmployeeIds = employees.map((employee) => employee.id);
  await preloadEvaluationEmployeeRows(env, batchEmployeeIds, evaluationReadCache);
  await preloadEvaluationScheduleAssignments(
    env,
    batchEmployeeIds,
    evaluationReadCache,
  );
  await Promise.all([
    preloadEvaluationLifecycleEvents(
      env,
      batchEmployeeIds,
      evaluationReadCache,
    ),
    preloadEvaluationTimeEvents(
      env,
      batchEmployeeIds,
      today,
      tomorrow,
      timeZone,
      evaluationReadCache,
    ),
    preloadEvaluationLeaveData(
      env,
      batchEmployeeIds,
      today,
      tomorrow,
      timeZone,
      evaluationReadCache,
    ),
  ]);

  const batchCompleted = await mapLimit(employees, 3, async (employee) => {
    const evaluation = await evaluateEmployee(env, employee.id, today, tomorrow, {
      asOf: now,
      timezone: timeZone,
      readCache: evaluationReadCache,
    });
    if (!evaluation) return;
    const shifts = evaluation.shifts || [];
    const evaluations = new Map(
      (evaluation.evaluations || []).map((item) => [
        item.evaluation.shiftId,
        item.evaluation,
      ]),
    );

    for (const shift of shifts) {
      const start = Date.parse(shift.scheduledStart);
      const end = Date.parse(shift.scheduledEnd);
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      const shiftEvaluation = evaluations.get(shift.shiftId)
        || Array.from(evaluations.values()).find((item) => item.shiftId.startsWith(shift.shiftId));
      if (
        shiftEvaluation?.status === "LEAVE" ||
        shiftEvaluation?.status === "HOLIDAY" ||
        shiftEvaluation?.status === "REST" ||
        shiftEvaluation?.status === "INVALID"
      ) continue;

      if (
        reminderRule?.enabled &&
        !shift.actualStart &&
        start > now.getTime() &&
        start <= now.getTime() + reminderRule.leadMinutes * 60_000
      ) {
        const localStart = new Intl.DateTimeFormat("ar", {
          timeZone,
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date(start));
        if (reminderRule.recipients.includes("employee")) {
          const queued = await enqueueNotificationOnce(env.DB, {
            eventKey: "shift_reminder",
            dedupeKey: `shift-reminder:${shift.shiftId}`,
            recipientId: employee.id,
            recipientRole: "employee",
            rule: reminderRule,
            payload: {
              title: "تذكير بموعد الدوام",
              body: `يبدأ دوامك في ${localStart}.`,
              url: "/employee/attendance",
              type: "shift-reminder",
            },
            severity: "info",
          });
          if (queued) sent += 1;
        }
        const reminderRecipients = await getNotificationRecipients(
          env.DB,
          employee.id,
          reminderRule.recipients,
        );
        for (const recipient of reminderRecipients) {
          const queued = await enqueueNotificationOnce(env.DB, {
            eventKey: "shift_reminder",
            dedupeKey: `shift-reminder:${shift.shiftId}`,
            recipientId: recipient.id,
            recipientRole: recipient.role,
            rule: reminderRule,
            payload: {
              title: "اقتراب موعد دوام موظف",
              body: `سيبدأ دوام ${evaluation.employee.name} في ${localStart}.`,
              url: "/manager/daily-roster",
              type: "shift-reminder",
            },
            severity: "info",
          });
          if (queued) sent += 1;
        }
      }

      if (
        checkoutRule?.enabled &&
        shift.actualStart &&
        !shift.actualEnd &&
        now.getTime() >= end + checkoutRule.graceMinutes * 60_000
      ) {
        await notifyEmployeeAndManagers(env, {
          eventKey: "missing_checkout",
          dedupeKey: `missing-checkout:${shift.shiftId}`,
          employeeId: employee.id,
          employeeBody: "انتهى وقت مناوبتك ولم تسجل الانصراف بعد. يرجى تسجيل الانصراف أو مراجعة المسؤول.",
          title: "لم يتم تسجيل الانصراف",
          body: `لم يُسجل انصراف ${evaluation.employee.name} بعد نهاية المناوبة المحددة.`,
          url: "/employee/attendance",
        });
        sent += 1;
      }

      if (
        absenceRule?.enabled &&
        !shift.actualStart &&
        dayKey(new Date(start), timeZone) === today &&
        now.getTime() >= start + absenceRule.graceMinutes * 60_000
      ) {
        if (absenceRule.recipients.includes("employee")) {
          const queued = await enqueueNotificationOnce(env.DB, {
            eventKey: "employee_absence",
            dedupeKey: `employee-absence:${shift.shiftId}`,
            recipientId: employee.id,
            recipientRole: "employee",
            rule: absenceRule,
            payload: {
              title: "لم يتم تسجيل حضورك",
              body: "لم يظهر تسجيل حضورك للمناوبة المجدولة بعد انتهاء مهلة السماح. يرجى مراجعة المسؤول.",
              url: "/employee/attendance",
              type: "employee-absence",
            },
            severity: "warning",
          });
          if (queued) sent += 1;
        }
        const recipients = await getNotificationRecipients(
          env.DB,
          employee.id,
          absenceRule.recipients,
        );
        for (const recipient of recipients) {
          const queued = await enqueueNotificationOnce(env.DB, {
            eventKey: "employee_absence",
            dedupeKey: `employee-absence:${shift.shiftId}`,
            recipientId: recipient.id,
            recipientRole: recipient.role,
            rule: absenceRule,
            payload: {
              title: "غياب موظف",
              body: `لم يُسجل حضور ${evaluation.employee.name} للمناوبة المجدولة.`,
              url: "/manager",
              type: "employee-absence",
            },
            severity: "warning",
          });
          if (queued) sent += 1;
        }
      }
    }
  });

  // Commit the cursor only after every employee in this batch has completed.
  // Per-employee failures are logged but keep the same batch for the next tick.
  if (batchCompleted) await saveEmployeeShiftCursor(env, employees);
  return sent;
}

async function processAnomalies(env: Env, now: Date): Promise<number> {
  const rule = await getNotificationRule(env.DB, "attendance_anomaly");
  if (!rule?.enabled) return 0;
  const since = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  const rows = await env.DB
    .prepare(
      `SELECT a.id,a.employee_id AS employeeId,a.type,a.score,a.evidence,
              a.detected_at AS detectedAt,e.name AS employeeName
         FROM anomaly_events a
         LEFT JOIN employees e ON e.id=a.employee_id
        WHERE a.status='new' AND a.detected_at>=?
        ORDER BY a.detected_at,a.id
        LIMIT 100`,
    )
    .bind(since)
    .all<any>();
  let sent = 0;
  for (const row of rows.results || []) {
    const employeeId = String(row.employeeId || "");
    if (!employeeId) continue;
    if (rule.recipients.includes("employee")) {
      const queued = await enqueueNotificationOnce(env.DB, {
        eventKey: "attendance_anomaly",
        dedupeKey: `attendance-anomaly:${row.id}`,
        recipientId: employeeId,
        recipientRole: "employee",
        rule,
        payload: {
          title: "تنبيه بخصوص تسجيل حضور",
          body: "رُصد تسجيل غير طبيعي مرتبط بسجل حضورك. يرجى مراجعة الإدارة.",
          url: "/employee/attendance",
          type: "attendance-anomaly",
        },
        severity: "warning",
      });
      if (queued) sent += 1;
    }
    const recipients = await getNotificationRecipients(
      env.DB,
      employeeId,
      rule.recipients,
    );
    for (const recipient of recipients) {
      const queued = await enqueueNotificationOnce(env.DB, {
        eventKey: "attendance_anomaly",
        dedupeKey: `attendance-anomaly:${row.id}`,
        recipientId: recipient.id,
        recipientRole: recipient.role,
        rule,
        payload: {
          title: "تسجيل حضور غير طبيعي",
          body: `رُصدت حالة ${row.type} للموظف ${row.employeeName || employeeId}.`,
          url: "/manager",
          type: "attendance-anomaly",
        },
        severity: "warning",
      });
      if (queued) sent += 1;
    }
  }
  return sent;
}

async function processLateRosterApprovals(env: Env, now: Date): Promise<number> {
  const rule = await getNotificationRule(env.DB, "roster_approval_late");
  if (!rule?.enabled) return 0;
  const timeZone = await systemTimeZone(env);
  const today = dayKey(now, timeZone);
  const fromDay = addDays(today, -31);
  const toDay = addDays(today, 62);
  const monthRows = await env.DB
    .prepare(
      `SELECT DISTINCT substr(roster_date,1,7) AS rosterMonth
         FROM daily_roster_assignments
        WHERE roster_date>=? AND roster_date<=?
        ORDER BY rosterMonth
        LIMIT 6`,
    )
    .bind(fromDay, toDay)
    .all<{ rosterMonth: string }>();
  let sent = 0;

  for (const monthRow of monthRows.results || []) {
    const month = String(monthRow.rosterMonth || "");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) continue;
    const state = await env.DB
      .prepare(
        `SELECT status,specialties_json AS specialtiesJson,
                snapshot_hash AS snapshotHash,deadline_at AS deadlineAt
           FROM daily_roster_approval_state
          WHERE roster_month=? LIMIT 1`,
      )
      .bind(month)
      .first<any>();
    let specialties: string[] = [];
    if (state) {
      try {
        const parsed = JSON.parse(String(state.specialtiesJson || "[]"));
        specialties = Array.isArray(parsed) ? parsed.map(String) : [];
      } catch {
        continue;
      }
    }
    const snapshot = await dailyRosterSnapshot(env.DB, month, specialties);
    if (!snapshot.count) continue;
    const deadlineAt = String(state?.deadlineAt || await dailyRosterApprovalDeadline(
      env.DB,
      month,
      rule.deadlineTime,
      timeZone,
    ));
    const deadlineMs = Date.parse(deadlineAt);
    if (!Number.isFinite(deadlineMs) || now.getTime() < deadlineMs) continue;

    const stale = Boolean(state && snapshot.hash !== String(state.snapshotHash || ""));
    if (state?.status === "approved" && !stale) continue;

    const employeeIds = await dailyRosterEmployeeIds(
      env.DB,
      month,
      specialties,
    );
    const recipientMap = new Map<string, { id: string; role: NotificationRole }>();
    for (const employeeId of employeeIds) {
      if (rule.recipients.includes("employee")) {
        const queued = await enqueueNotificationOnce(env.DB, {
          eventKey: "roster_approval_late",
          dedupeKey: `roster-approval-late:${month}:${snapshot.hash}`,
          recipientId: employeeId,
          recipientRole: "employee",
          rule,
          payload: {
            title: "تأخر اعتماد جدول المناوبات",
            body: `لم يعتمد جدول المناوبات لشهر ${month} بعد الموعد المحدد.`,
            url: "/employee/attendance",
            type: "roster-approval-late",
          },
          severity: "warning",
        });
        if (queued) sent += 1;
      }
      const scoped = await getNotificationRecipients(
        env.DB,
        employeeId,
        rule.recipients.filter((role) => role !== "employee"),
      );
      for (const recipient of scoped)
        recipientMap.set(recipient.id, recipient);
    }

    const body = stale
      ? `تغيرت تكليفات جدول المناوبات لشهر ${month} بعد إرساله، ويجب إعادة إرساله للاعتماد.`
      : state?.status === "rejected"
        ? `رُفض جدول المناوبات لشهر ${month} ولم تُرسل نسخة جديدة للاعتماد.`
        : state?.status === "pending"
          ? `جدول المناوبات لشهر ${month} ما زال بانتظار الاعتماد بعد الموعد المحدد.`
          : `لم يُرسل جدول المناوبات لشهر ${month} للاعتماد قبل الموعد المحدد.`;

    for (const recipient of recipientMap.values()) {
      const queued = await enqueueNotificationOnce(env.DB, {
        eventKey: "roster_approval_late",
        dedupeKey: `roster-approval-late:${month}:${snapshot.hash}`,
        recipientId: recipient.id,
        recipientRole: recipient.role,
        rule,
        payload: {
          title: "تأخر اعتماد جدول المناوبات",
          body,
          url: "/manager/daily-roster",
          type: "roster-approval-late",
        },
        severity: "warning",
      });
      if (queued) sent += 1;
    }
  }
  return sent;
}

export async function runShiftNotifications(
  env: Env,
  now = new Date(),
): Promise<number> {
  const leaseToken = await acquireShiftNotificationLease(env, now);
  if (!leaseToken) return 0;
  try {
    return await processEmployeeShifts(env, now);
  } finally {
    try {
      await releaseShiftNotificationLease(env, leaseToken);
    } catch (error) {
      console.error(
        "[notification-automation] shift lease release failed",
        notificationAutomationErrorDetails(error),
      );
    }
  }
}

export async function runSecondaryAttendanceNotifications(
  env: Env,
  now = new Date(),
  options: { includeRoster?: boolean } = {},
): Promise<{ anomalyNotifications: number; rosterNotifications: number }> {
  const anomalyNotifications = await processAnomalies(env, now);
  const rosterNotifications = options.includeRoster === false
    ? 0
    : await processLateRosterApprovals(env, now);
  return { anomalyNotifications, rosterNotifications };
}

export async function runAttendanceNotifications(env: Env, now = new Date()): Promise<{
  shiftNotifications: number;
  anomalyNotifications: number;
  rosterNotifications: number;
}> {
  const [shiftNotifications, secondary] = await Promise.all([
    runShiftNotifications(env, now),
    runSecondaryAttendanceNotifications(env, now),
  ]);
  return { shiftNotifications, ...secondary };
}
