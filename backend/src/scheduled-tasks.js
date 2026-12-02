export const MONTHLY_LEAVE_BALANCE_CRON = "0 2 1 * *";

export function isMonthlyLeaveBalanceSchedule(cron) {
  return cron === MONTHLY_LEAVE_BALANCE_CRON;
}
