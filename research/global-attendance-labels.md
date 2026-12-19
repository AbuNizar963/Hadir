# Global attendance terminology research

## Sources
- SAP SuccessFactors Time Tracking: https://help.sap.com/docs/successfactors-time-tracking/manage-time-tracking-test-script/manage-time-tracking
  - Uses Late Comer Detection for clock-ins after planned start.
  - Uses Clock In / Clock Out and identifies missing Clock Out as an unpaired time event needing repair.
- SAP SuccessFactors Time Type: https://help.sap.com/docs/successfactors-employee-central/implementing-time-management-in-sap-successfactors/time-type
  - Distinguishes classifications: Absence, Attendance, On Call, Break.
- Oracle HCM Attendance Tracking Introduction: https://docs.oracle.com/en/cloud/saas/readiness/hcm/25a/tila-25a/25A-time-labor-wn-f36452.htm
  - Official rule templates: Tardy, Leave Early, Unplanned Absence, No Show or Absence.
  - Uses grace periods, scheduled/reporting times, violations, and excusing violations.
- Workday Time & Attendance: https://www.workday.com/en-us/products/workforce-management/time.html
  - Groups time tracking with absence, scheduling, HCM, and payroll; uses time entry, approvals, validation alerts, and time/absence issues.
- BambooHR Time & Attendance: https://help.bamboohr.com/s/article/2066697
  - Distinguishes scheduled shifts from actual worked time; classifies punches as normal or unscheduled and uses time off/holidays.

## Recommended Hadir labels
- PRESENT: حاضر في الموعد
- LATE: حضور متأخر
- ABSENT: غياب غير مبرر (only when no approved reason exists); otherwise غياب
- NOT_STARTED: لم يبدأ وقت الدوام
- REST: يوم راحة مجدول
- LEAVE: إجازة معتمدة
- PERMISSION: غياب/خروج بإذن معتمد (choose مستأذن in short badge)
- ESCAPED: انصراف دون تصريح (or حالة انصراف تحتاج مراجعة if evidence is not conclusive)
- HOLIDAY: عطلة رسمية
- INVALID: خلل في جدول الدوام
- MISSING_CHECKOUT: لم يسجل الانصراف

## Report notes
- LATE: تأخر عن بداية الدوام بمقدار {minutes} دقيقة
- ABSENT: لم يسجل حضورًا ولم يوجد عذر معتمد
- MISSING_CHECKOUT: سجل حضورًا ولم يسجل الانصراف
- EARLY_LEAVE: انصرف قبل نهاية الدوام بمقدار {minutes} دقيقة
- OVERTIME: عمل إضافي بمقدار {minutes} دقيقة
- ESCAPED: انصراف دون تصريح؛ يحتاج إلى مراجعة الإدارة
- REST/LEAVE/PERMISSION/HOLIDAY: do not add disciplinary note; show the approved/scheduled reason.
