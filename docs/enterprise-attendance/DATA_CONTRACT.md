# عقد البيانات والعقود الذهبية

## الإصدارات

| الثابت | القيمة |
|---|---|
| `CONTRACT_VERSION` | `hadir.attendance.v1` |
| `ENGINE_VERSION` | `enterprise-attendance-1.0.2` |
| `DEFAULT_POLICY_VERSION` | `policy-default-1.0.0` |

أي تغيير في شكل العقد أو معنى حقوله يتطلب رفع `CONTRACT_VERSION`. أما تغيير خوارزمية
الاحتساب فيتطلب رفع `ENGINE_VERSION` وتحديث `expected.json`؛ ولا يتغير إصدار العقد
ما دام شكل الاستجابة ومعاني حقولها ثابتين.

## نموذج البيانات (D1 — الترحيل 0029)

### `raw_time_events`

| الحقل | النوع | ملاحظات |
|---|---|---|
| `event_id` | TEXT PK | معرّف الحدث |
| `employee_id` | TEXT | مرجع منطقي للموظف |
| `event_type` | TEXT | CHECK_IN / CHECK_OUT / BREAK_START / BREAK_END / ADJUSTMENT |
| `occurred_at` | TEXT | UTC ISO مطلق |
| `server_received_at` | TEXT | وقت الاستلام في Worker |
| `timezone` | TEXT | IANA وقت الحدث |
| `source` | TEXT | WEB/MOBILE/DEVICE/ADMIN/VIP/AUTO/IMPORT/CORRECTION |
| `provenance_json` | TEXT | منفّذ/دور/قناة |
| `idempotency_key` | TEXT | فريد لكل موظف |
| `schedule_assignment_id` | TEXT | الإسناد المطبق إن وُجد |
| `policy_version`, `engine_version` | TEXT | إصدارات الاحتساب |
| `sequence` | INTEGER | ترتيب الحدث |
| `created_at` | TEXT | طابع زمني |

قيود: `UNIQUE (employee_id, idempotency_key)`. Triggers `raw_time_events_immutable_update`
و`raw_time_events_immutable_delete` تمنعان أي تعديل أو حذف في المكان.

يجب إرسال occurred_at كتوقيت ISO-8601 مطلق مع Z أو فرق زمني صريح؛ يرفض المحرك الوقت المحلي المجرد. المنطقة الزمنية لا تؤخذ من الهاتف، بل يحلها الخادم من timezone_history في تاريخ وقوع الحدث ثم من إعداد النظام، ويحفظ معرف تغيير المنطقة ضمن provenance_json. كما يحل الخادم schedule_assignment_id من الإسناد الساري في التاريخ المحلي للحدث عند الإدراج، ولا يثق بمعرف يرسله العميل.


في مسار الحضور العام عبر \`/api/attendance\` لا يُقبل وقت الحدث من الهاتف؛ يحدد Worker \`timestamp\` من ساعته عند الاستلام، ويكتب \`server_received_at\` في سجل المرآة. يعيد \`/api/system/timezone\` المنطقة الزمنية و\`serverNow\`، ويزامن تطبيق Flutter ساعة العمل مع الخادم ثم يستخدم ساعة monotonic بين عمليات المزامنة. عدّاد التحقق في الواجهة إرشادي فقط، والتحقق النهائي من صلاحية التحدي ووقت المناوبة على الخادم.

لمنع ضياع نتيجة الحضور عند انقطاع الاتصال بعد نجاح الكتابة، يربط migration \`0040_attendance_challenge_idempotency.sql\` معرّف التحدي الصادر من الخادم بعمود \`attendance.challenge_id\` مع فهرس فريد جزئي. إعادة إرسال التحدي نفسه من الموظف والجهاز نفسيهما تعيد سجل الحضور الأصلي بدلاً من إنشاء حدث ثانٍ أو إظهار فشل مضلل. يحتفظ Flutter بمحاولة غير مؤكدة في \`flutter_secure_storage\` ويعيد مزامنتها؛ إذا انتهت صلاحية التحدي ولم يكن هناك سجل محفوظ، يرفض الخادم المحاولة ويطلب تسجيلًا جديدًا.

### `event_corrections`

`correction_id`, `event_id`, `action` (`VOID` أو `AMEND`), `reason` (إلزامي), `actor_id`,
`actor_name`, `created_at`, `replacement_json` (للـ AMEND). الحدث الأصلي يبقى، والتصحيح يُطبق
عند القراءة بترتيب `created_at`.

### `schedule_assignments`

`id`, `employee_id`, `effective_from`, `effective_to` (مفتوح)، `schedule_json`, `policy_version`,
`created_at`, `created_by`, `reason`, `supersedes_id`. Triggers
`schedule_assignments_no_overlap_insert/update` تمنع تداخل الفترات لنفس الموظف.

`schedule_json` يدعم:
- `FIXED`: أيام عمل + مقاطع (segments) لكل يوم.
- `ROTATION`: `daysOn`/`daysOff`/`startDate`/مقاطع، مع مناوبات 24/36/48/72 ساعة.
- مقاطع متعددة (split shift) واستراحات مدفوعة وغير مدفوعة.
- كل مقطع يدعم `dayOffset` و`durationMinutes` و`breakMinutes` و`paidBreak`.
  `dayOffset` يحسب من تاريخ المناوبة الأساسي؛ لذلك قد يبدأ المقطع في يوم محلي تالٍ
  مع بقائه ضمن سجل يوم المناوبة الأساسي.
- يرفض التحقق المقاطع المتداخلة، وإزاحة اليوم غير الصحيحة، والمدة/الاستراحة غير الصالحة،
  والمنطقة الزمنية غير المعروفة. كما تُراعى تحذيرات DST عند توسيع المواعيد الفعلية.
- تُحتسب الاستراحة المجدولة عند غياب أحداث استراحة فعلية؛ وإذا وُجدت أحداث فعلية
  فيُستخدم مجموعها. يُخصم الجزء غير المدفوع فقط من الدقائق الفعلية والمجدولة.

### `timezone_history`

`id`, `timezone`, `effective_from`, `effective_to`, `reason`, `changed_by`, `created_at`.
تاريخ زمني للنظام؛ الأحداث تُحل وفق تاريخ وقوعها، ولا تُعاد كتابة اللحظات القديمة.

### `attendance_evaluations`

نسخ مُصدّرة: `id`, `employee_id`, `shift_id`, `attendance_day`, `version`, `supersedes_id`,
`reason`, `result_json`, `computed_at`, `as_of`, `engine_version`, `policy_version`, `timezone`,
`inputs_hash`, `diff_json`, بقيود `UNIQUE (shift_id, version)`. Triggers تمنع UPDATE/DELETE؛
إعادة الحساب تُدرج نسخة جديدة وتربطها بـ `supersedes_id`.

### `employee_lifecycle_events`

`id`, `employee_id`, `event_type` (HIRE/START/SUSPEND/RESUME/LEAVE/RETURN/TRANSFER/TERMINATE/REHIRE),
`effective_date`, `data_json`, `reason`, `created_by`, `created_at`. إلحاق فقط، مؤرخة السريان، وتحميها migration 0038_employee_lifecycle_immutable.sql بمشغلات تمنع UPDATE/DELETE.

قواعد الحالة التاريخية: HIRE يضع الموظف بانتظار المباشرة (suspended)؛ START وRESUME وRETURN وREHIRE تجعل الحالة active؛ SUSPEND وLEAVE تجعلها suspended؛ TERMINATE يجعلها terminated؛ وTRANSFER لا يغير أهلية الحضور. يُختار آخر حدث حالة ساري في تاريخ المناوبة، ولا يُعاد تفسير الماضي بحالة الموظف الحالية. إذا لم يوجد أي حدث دورة حياة، يبقى employees.status هو fallback التوافقي.

الواجهات: GET /api/enterprise/employees/:id/lifecycle لقراءة التاريخ ضمن نطاق الصلاحية، وPOST /api/enterprise/employees/:id/lifecycle لإضافة حدث بسبب إلزامي، مع سجل تدقيق. الإدارة للمالك/المدير فقط؛ الموظف يقرأ سجله فقط.

عند وجود موظف موقوف أو منتهي الخدمة في تاريخ المناوبة، يضاف EMPLOYEE_NOT_ACTIVE بمستوى BLOCKING، ولا يُحتسب غياب غير مبرر؛ إذا لم يوجد حدث حضور تكون الحالة INVALID بدلاً من ABSENT.

### `enterprise_audit_log`

`id`, `actor_id`, `actor_name`, `action`, `subject`, `detail`, `timestamp`.

### سجل إعدادات النظام (D1 — الترحيل 0040)

يضيف `settings_audit_log` سجلاً append-only لكل تغيير فعلي في `settings`. تحفظ كل حركة المفتاح،
والقيمة السابقة والجديدة عند كونها غير حساسة، ومعرف الفاعل ودوره وسبب التغيير ووقت التنفيذ.
تُنفذ كتابة سجل التدقيق وتحديث الإعداد في `D1 batch` واحدة حتى لا ينفصل التغيير عن أثره التدقيقي.
لا تُسجل القيم السرية؛ تحفظ الحركة بعلامة `redacted=1` وقيمتي سابقة/جديدة فارغتين.
تمنع مشغلات SQLite التعديل والحذف المباشرين لسجل التدقيق.

- `PUT /api/settings`: يحدّث الإعدادات ويضيف سجلات التدقيق، مع دعم `reason` اختياري.
- `GET /api/settings/history?key=&limit=`: يقرأ السجل للمالك/المدير فقط، بحد أقصى 200 حركة.
- فحص `/api/deployment/compatibility` يتطلب الجدول ومشغلات الحماية ويعلن `versioned-settings-audit-v1`.

هذا ليس بعدُ نظام سياسات مؤرخة أو rollback للإعدادات؛ هذه القدرات تبقى ضمن المتطلبات غير المكتملة.

### حقائق الحضور اليومية والتتبّع

تُخزّن `attendance_reporting_facts` صفاً واحداً لكل موظف/يوم. الحقول العددية
(`worked_minutes`, `expected_minutes`, `late_minutes`, `early_leave_minutes`,
`overtime_minutes`, `permission_minutes`, `hourly_leave_minutes`,
`approved_excused_minutes`) هي نتائج يومية مجمّعة، وليست بديلاً عن تفاصيل المقاطع.

- `attendance_event_ids_json` يحتفظ بمعرّفات جدول `attendance` القديم فقط؛ لا تُدرج
  فيه معرّفات `raw_time_events` حتى لا تنكسر واجهات التفاصيل القديمة.
- تحفظ أدلة المحرك المركزي داخل `schedule_snapshot_json.enterprise`:
  `rawEventIds`, `correctionIds`, `unassignedEventIds`, `leaveRequestIds`,
  `inputHash`, و`segments[]`. لكل مقطع معرف مناوبة وأوقات مجدولة/فعلية
  ودقائق الاستراحة والدقائق المحسوبة ومعرّفات أحداثه وبصمة مدخلاته.
- تتضمن `request_ids_json` معرفات طلبات الإجازة والاستئذان القديمة وطلبات HR
  المرتبطة بالتقييم. يعيد drilldown مصادرها منفصلة في `requests` و
  `hrLeaveRequests`، ويعيد الأحداث الخام والتصحيحات في `rawEvents` و
  `eventCorrections`.
- لا يجوز إعادة استخدام معرّف `raw_time_events.event_id` في
  `attendance_event_ids_json`; لكل مصدر حقل ومسار قراءة مستقل.
- تُحسب الاستئذانات والإجازات الزمنية على تقاطعها الفعلي مع كل مقطع. وتحوّل
  الإجازات اليومية المعتمدة إلى فترات محلية كاملة حتى لا تُحتسب إجازة يوم
  أساس المناوبة خطأً على مقطع يبدأ في يوم آخر.
- عند إعادة البناء، لا تستبدل نتيجة ذات `historical_data_quality = exact`
  بنتيجة أقل جودة إذا بقيت المدخلات والأدلة وبصمة الحساب كما هي. إذا تغيرت
  الأحداث أو التصحيحات أو الطلبات أو الجدول أو السياسة، يعاد احتساب الدقائق؛
  وتبقى لقطة الإسناد الدقيقة محفوظة مع إثرائها بأدلة المحرك الجديد.

### بصمة التقييم

تتضمن `inputs_hash` بيانات المناوبة والمقطع والإسناد والجدول والمنطقة الزمنية
والسياسة والسماحيات والإجازات والحالة التاريخية. أي تغيير مؤثر في هذه المدخلات
يُنتج بصمة مختلفة، ويمنع اعتبار نتيجة قديمة مطابقة لمدخلات جديدة.

## عقد السيناريو الذهبي

`contracts/attendance/v1/scenarios.json` يحتوي 20 سيناريو، كل سيناريو:

```json
{
  "name": "overnight",
  "description": "مناوبة ليلية تمتد إلى اليوم التالي",
  "from": "2026-03-02", "to": "2026-03-03",
  "asOf": "2026-03-03T12:00:00.000Z",
  "timezone": "Asia/Damascus",
  "employeeStatus": "active",
  "assignments": [{ "id": "A1", "effectiveFrom": "...", "effectiveTo": null, "schedule": { "...": "..." } }],
  "events": [{ "type": "CHECK_IN", "occurredAt": "..." }],
  "requests": [],
  "holidays": []
}
```

`expected.json` يُولَّد من محرك TypeScript عبر `backend/scripts/generate-enterprise-fixtures.ts`
ويُستهلك حرفياً في اختبارات TS وDart. أي تعديل يدوي على `expected.json` ممنوع؛ التوليد هو المصدر.

## حقول التقييم الأساسية

| الحقل | المعنى |
|---|---|
| `scheduledMinutes` | المدة المجدولة للمناوبة |
| `actualMinutes` | من أول دخول معتمد إلى آخر خروج معتمد داخل المناوبة |
| `expectedMinutes` | المتوقع بعد الإجازات/العطلات/الجدول |
| `estimatedMinutes` | تقدير للمناوبة المفتوحة (لا يُعتمد) |
| `approvedMinutes` | المعتمد بعد المراجعة/السياسة |
| `payableMinutes` | القابل للدفع بعد القص/السقف |
| `lateMinutes`, `earlyLeaveMinutes`, `overtimeMinutes` | فروق محسوبة وفق السماحيات |
| `nightMinutes`, `holidayMinutes` | ضمن نافذة الليل/العطلة الرسمية |
| `exceptions[]` | `{ code, severity, message, eventIds, minutes }` |

## تقارير API

| التقرير | الشكل |
|---|---|
| `activity` | `{ events: [{ eventId, employeeId, type, occurredAt, localTime, timezone, source, deviceId, shiftId, scheduleAssignmentId, voided, amended }] }` |
| `day-status` | `{ counts, employees: [{ employeeId, employeeName, jobNumber, attendanceDay, status, scheduled, actualStart, actualEnd, scheduledStart, scheduledEnd, minutes, exceptions, shiftIds }] }` |
| `shifts` | `{ shifts: [{ shiftId, employeeId, scheduledStart, scheduledEnd, actualStart, actualEnd, status, breakMinutes, paidBreakMinutes, unpaidBreakMinutes, workedMinutes, calendarDays, spansDays, exceptions }] }` |
| `hours` | `{ rows: [{ employeeId, attendanceDay, shifts, minutes }] }` |
| `employees` | `{ employees: [{ id, name, jobNumber, status }] }` |

سياسة احتفاظ مرفقات الإجازة اختيارية: تضبطها قيمة `HR_LEAVE_ATTACHMENT_RETENTION_DAYS` كعدد أيام صحيح موجب (حتى 36500). إذا لم تضبط القيمة، يبقى `expiresAt` فارغاً ولا تُحذف المرفقات تلقائياً. عند ضبطها، ينظف Worker العناصر المنتهية على دفعات؛ ولا تُعلّم metadata كمحذوفة إلا بعد نجاح حذف R2، وتبقى قابلة لإعادة المحاولة عند الفشل.

في سجل المناوبة، `breakMinutes` هو إجمالي الاستراحة الفعلي إذا سُجلت أحداث
`BREAK_START/BREAK_END`؛ وإذا لم تُسجل أحداث استراحة، يستخدم النظام الاستراحة
المجدولة كقيمة احتياطية. يُحتسب `paidBreakMinutes` حتى سقف الاستراحة المدفوعة
المحددة في الجدول، وما يتجاوزها يسجل `unpaidBreakMinutes` ويُخصم من
`workedMinutes`. الاستراحات الفعلية غير المجدولة تعامل كغير مدفوعة. كما أن
`scheduledMinutes` يطرح الاستراحة المجدولة غير المدفوعة فقط.

`shiftId` في تقرير الحركة لا يُملأ إلا بمعرف مناوبة مقترن فعلياً؛ `scheduleAssignmentId` يعرض إسناد الجدول ولا يجوز استخدامه بديلاً عن معرف المناوبة.\n\n`minutes` في التقارير يحوي: `scheduled, actual, expected, estimated, approved, payable, late,
earlyLeave, overtime, night, holiday`.

## التكافؤ بين TS وDart

- `lib/core/attendance_engine/*.dart` يعيد تنفيذ نفس الخوارزميات بلا اعتماد على Flutter.
- `tool/attendance_engine_verify` يقرأ نفس ملفات `contracts/attendance/v1` ويقارن الناتج حقلاً بحقل.
- 22/22 سيناريو متطابقة، إضافة إلى اختبارات DST مستقلة.
