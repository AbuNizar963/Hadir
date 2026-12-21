/**
 * Identifies the monthly maintenance window used for report archiving.
 *
 * Production retains its dedicated monthly cron. Staging can share its
 * five-minute cron and identify the equivalent monthly window from the
 * scheduled timestamp, freeing one account-level Cron Trigger without
 * changing when monthly maintenance runs.
 */
export const MONTHLY_REPORT_ARCHIVE_CRON = "0 12 1 * *";
export const FIVE_MINUTE_MAINTENANCE_CRON = "*/5 * * * *";

export function isMonthlyReportArchiveSchedule(cron, scheduledTime) {
  if (cron === MONTHLY_REPORT_ARCHIVE_CRON) return true;
  if (cron !== FIVE_MINUTE_MAINTENANCE_CRON || !Number.isFinite(scheduledTime))
    return false;

  const scheduled = new Date(scheduledTime);
  return (
    scheduled.getUTCDate() === 1 &&
    scheduled.getUTCHours() === 12 &&
    scheduled.getUTCMinutes() === 0 &&
    scheduled.getUTCSeconds() === 0 &&
    scheduled.getUTCMilliseconds() === 0
  );
}
