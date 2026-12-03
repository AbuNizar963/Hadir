# محرك الحضور المؤسسي — المعمارية ومصدر الحقيقة

هذه الوثيقة تصف محرك الحضور المؤسسي المضافة في الفرعين `feature/enterprise-attendance-engine-web`
و`feature/enterprise-attendance-engine-flutter`، وتشرح الوضع قبل التعديل وبعده، ومصدر الحقيقة،
وقواعد الاحتساب، وحدود التنفيذ الحالية. راجع أيضاً `DATA_CONTRACT.md` و`TEST_RESULTS.md`
و`BASELINE.md` و`FIREBASE_AUDIT.md` في المجلد نفسه.

## 1. النطاق

- الحضور والانصراف، المناوبات الثابتة والمتناوبة (24/36/48/72 ساعة)، المناوبات الليلية ومتعددة الأيام.
- مناطق زمنية تاريخية وفق IANA لكل حدث، مع معالجة التوقيت الصيفي (DST).
- إقران الدخول والخروج داخل المناوبة لا داخل اليوم التقويمي.
- تصحيحات موثقة على أحداث خام غير قابلة للتعديل الصامت.
- محرك تقييم موحد للساعات: مجدول/فعلي/متوقع/مقدّر/معتمد/قابل للدفع + الإضافي والليلي والعطلة.
- تقارير: حركة اليوم، حالة اليوم، المناوبات، الساعات.
- لا تغيير على تصميم التقرير اليومي المعتمد (`GlobalAttendanceReports.tsx`).

## 2. المعمارية قبل وبعد

### قبل

| الطبقة | الحالة |
|---|---|
| الواجهة | React + TypeScript + Vite، تقارير من `/api/manager/attendance-center` |
| الخلفية | Cloudflare Worker واحد + D1 (SQL) + R2 + Durable Objects |
| الحضور | جدول `attendance` بأحداث مسطحة (`check-in`/`check-out`) بلا نسخ ولا تصحيحات |
| الاحتساب | منطق موزّع بين الواجهة والخلفية، مع سكربتات JS قديمة وتقارير متعددة |
| المناطق الزمنية | إعداد واحد `settings` + عمود نصي، بلا تاريخ سريان |
| المناوبات | `schedule_type` + `rotation_*` على جدول الموظف مباشرة |

### بعد

| الطبقة | الحالة |
|---|---|
| الحضور الخام | جدول `raw_time_events` (إلحاق فقط، triggers تمنع UPDATE/DELETE) |
| التصحيحات | `event_corrections` (سبب إلزامي، مُدخل، منفّذ، طابع زمني)؛ لا تعديل صامت |
| الجداول | `schedule_assignments` مؤرخة السريان + trigger يمنع التعارض |
| المناطق الزمنية | `timezone_history` مؤرخة + قرار منفصل لمعنى التاريخ التقويمي |
| التقييمات | `attendance_evaluations` نسخ مُصدّرة غير قابلة للتعديل + diff بين النسخ |
| دورة حياة الموظف | `employee_lifecycle_events` (تعيين/تعليق/إنهاء/إعادة) |
| التدقيق | `enterprise_audit_log` لكل عملية كتابة أو إعادة حساب |
| المحرك | وحدات TypeScript نقية (`time`, `schedules`, `pairing`, `evaluation`, `reports`, `corrections`) |
| الواجهات | `/api/enterprise/*` تُركّب قبل تمرير الطلب للخلفية القديمة |
| التوافق | الكتابة المزدوجة من المسار القديم إلى `raw_time_events` دون كسر المسار القديم |
| Flutter | عميل API داخل `lib/core/attendance_engine/api.dart` + محرك Dart مطابق للمحرك النقي |

مخطط تدفق مختصر:

```text
أجهزة/ويب/جوال/VIP/AUTO/IMPORT
        │ POST /api/enterprise/events (أو مسار الحضور القديم)
        ▼
raw_time_events (append-only) ──► event_corrections (سبب + مُدخل + وقت)
        │
        ├── schedule_assignments (مؤرخة، منع تعارض) + timezone_history
        ▼
 pairing.ts (إقران داخل المناوبة، مناوبات ليلية/متعددة الأيام)
        ▼
 evaluation.ts (مجدول/فعلي/متوقع/مقدّر/معتمد/قابل للدفع + استثناءات)
        ▼
 attendance_evaluations (نسخة مُصدّرة) + enterprise_audit_log
        ▼
 reports/activity | day-status | shifts | hours  ◄── واجهة الويب/Flutter
```

## 3. مصدر الحقيقة

1. **الحدث الخام** في `raw_time_events` هو المصدر الوحيد لوقت الحضور. لا يُحدَّث ولا يُحذف؛
   أي تغيير يمر عبر `event_corrections` ويظهر في التقارير بوسم «مصحح» أو «ملغى».
2. **الإسناد المجدول** في `schedule_assignments` هو مصدر الجدول، ويُفسَّر كما كان ساريًا وقت المناوبة،
   لا بالجدول الحالي (effective-dated، لا إعادة تفسير للماضي).
3. **المنطقة الزمنية** تُحل لكل حدث من `timezone_history` وفق تاريخ وقوعه، مع fallback إلى
   منطقة الموظف ثم منطقة النظام.
4. **التقييم المعتمد** هو صف `attendance_evaluations` النشط (version)؛ إعادة الحساب تنشئ نسخة جديدة
   وتحفظ فرقاً (diff) وسبباً إلزامياً ومسار تدقيق. التقارير تقرأ النسخ المحفوظة أو تعيد التقييم في الذاكرة
   للمعاينة دون كتابة.
5. **الطلبات** (إجازة/استئذان/انصراف) تُقرأ من جدول `requests` القائم وتُلغي الغياب أو تُفسّر الانصراف
   المبكر حسب النوع والحالة `approved`.

## 4. قواعد الاحتساب (ملخص تنفيذي)

### 4.1 الوقت والمنطقة الزمنية

- كل التخزين UTC مطلق؛ العرض محلي وفق IANA.
- الوقت المحلي الملتبس (تكرار الساعة في نهاية DST) → يُعتمد **الأقرب سابقاً (earliest)** مع تحذير
  `AMBIGUOUS_LOCAL_TIME`.
- الوقت المحلي غير الموجود (فجوة DST) → يُقدَّم للأمام بمقدار الفجوة مع تحذير `NONEXISTENT_LOCAL_TIME`.
- لا يُستخدم تاريخ اليوم التقويمي كبديل عن بداية المناوبة.

### 4.2 الإقران

- الدخول والخروج يُقرنان داخل نافذة المناوبة (بداية مجدولة − سماحية قبلية … نهاية + سماحية بعدية)،
  وليس داخل يوم تقويمي.
- دخول مكرر: يُعتمد أول دخول مع استثناء `DUPLICATE_CHECK_IN`.
- خروج بلا دخول: `CHECK_OUT_WITHOUT_CHECK_IN` ولا يُنشأ دخول وهمي.
- مناوبة بلا خروج: تبقى `OPEN` / `MISSING_CHECK_OUT`، وتصبح `OVERDUE_OPEN_SHIFT` بعد تجاوز نهايتها
  وسماحية، **ولا يُخترع خروج**.
- المناوبات الليلية والممتدة تُعرض بأيامها التقويمية في تقرير المناوبات مع `spansDays`.

### 4.3 الجداول

- أنواع: ثابت يومي، أسبوعي بأيام عمل، تناوب `N` أيام عمل / `M` أيام راحة (24/36/48/72 ساعة),
  وجداول مؤرخة تُستبدل بفترات سريان.
- السريان لا يعدّل تقييمات ماضية؛ إعادة الحساب تعيد تفسير التاريخ بالجدول الذي كان ساريًا حينها.
- تجاوز الحد الأقصى للمناوبة (`maxShiftMinutes = 4320`) يرفع استثناء.

### 4.4 السياسة الافتراضية (`policy-default-1.0.0`)

| الإعداد | القيمة |
|---|---|
| سماحية التأخير | 10 دقائق |
| سماحية الانصراف المبكر | 0 |
| سماحية الإضافي | 15 دقيقة، حد أدنى 0 وحد أقصى 240 دقيقة |
| التقريب | بلا تقريب (NONE) |
| نافذة الليل | 22:00 – 06:00 |
| الحد الأقصى للمناوبة | 4320 دقيقة (72 ساعة) |
| الاعتماد التلقائي | نعم |

كل تقييم يخزّن `policy_version` و`engine_version` (`enterprise-attendance-1.0.0`) و
`contract_version` (`hadir.attendance.v1`).

### 4.5 الحالات والاستثناءات

حالات المناوبة: `COMPLETE`, `OPEN`, `MISSING_CHECK_OUT`, `OVERDUE_OPEN_SHIFT`, `NO_SHOW`,
`SCHEDULED`, `INVALID`. حالات اليوم: `PRESENT`, `LATE`, `ABSENT`, `OPEN_SHIFT`, `LEAVE`,
`REST`, `HOLIDAY`, `NOT_STARTED`, `INVALID`.

من أبرز رموز الاستثناءات: `DUPLICATE_CHECK_IN`, `CHECK_OUT_WITHOUT_CHECK_IN`,
`MISSING_CHECK_OUT`, `OVERDUE_OPEN_SHIFT`, `NONEXISTENT_LOCAL_TIME`, `AMBIGUOUS_LOCAL_TIME`,
`EMPLOYEE_NOT_ACTIVE`, `FUTURE_EVENT`, `OUTSIDE_SHIFT_WINDOW`, `MAX_SHIFT_EXCEEDED`,
`HOLIDAY_WORK`, `LEAVE_CONFLICT`.

### 4.6 القيود الأمنية

- الأحداث المستقبلية (> 5 دقائق) مرفوضة إلا للأدوار `ADMIN`/`IMPORT`.
- مفتاح idempotency إلزامي بطول 8–200 حرف؛ إعادة الإرسال بنفس المفتاح ترجع نفس الحدث دون تكرار.
- إنشاء/تعديل الجداول: مالك/مدير. إدارة المناطق الزمنية: مالك فقط. إعادة الحساب: مالك/مدير مع سبب إلزامي.
- `terminated` → `EMPLOYEE_NOT_ACTIVE` ولا يُنشأ تقييم جديد.

## 5. واجهات API

| المسار | الوصف |
|---|---|
| `GET /api/enterprise/contract` | إصدار العقد والمحرك والسياسة |
| `POST/GET /api/enterprise/events` | تسجيل حدث خام / قراءة الأحداث |
| `POST /api/enterprise/events/:id/corrections` | تصحيح موثق بسبب |
| `GET/PUT /api/enterprise/schedules` | جداول مؤرخة |
| `GET/POST /api/enterprise/timezones` | مناطق زمنية تاريخية (المالك) |
| `GET /api/enterprise/reports/activity` | حركة اليوم حسب وقوع الحدث الفعلي |
| `GET /api/enterprise/reports/day-status` | حالة اليوم وعدّاداتها |
| `GET /api/enterprise/reports/shifts` | المناوبات وأيامها |
| `GET /api/enterprise/reports/hours` | الساعات المجدولة/الفعيلة/المعتمدة/القابلة للدفع |
| `GET /api/enterprise/evaluations` | النسخ المحفوظة |
| `GET /api/enterprise/evaluations/preview` | تقييم في الذاكرة دون كتابة |
| `POST /api/enterprise/evaluations/recompute` | نسخة جديدة + diff + سبب |
| `GET /api/enterprise/employees` | الموظفون النشطون من D1 |
| `GET /api/enterprise/timezone/resolve` | حل منطقة زمنية لتاريخ |

## 6. التوافق مع المسار القديم

- المسار القديم `POST /api/attendance` يبقى كما هو.
- بعد نجاح الإدراج القديم تُستدعى `mirrorLegacyAttendanceEvent` لكتابة حدث خام مقابل،
  وهي best-effort: فشلها لا يُفشل الطلب القديم، ويُسجَّل في سجلات العامل.
- الموظفون القدامى يُربطون بمحرك التقييم عبر `legacyAssignment(id = legacy:{employeeId})`
  إن لم يوجد إسناد صريح، حفاظاً على استمرارية التقارير.

## 7. حدود التنفيذ والمخاطر

- **لم تُطبَّق ترحيلات الإنتاج** ولم تُنشر أي نسخة؛ `0029_enterprise_attendance_engine.sql` جاهزة للتطبيق
  بموافقة المالك فقط.
- اختبارات الخلفية تعمل على محول D1 فوق `node:sqlite` وتطبّق ملف الترحيل الحقيقي، وليست بديلاً عن
  اختبار على بيئة D1 فعلية.
- لا تكامل Firestore/Firebase: المنصة Cloudflare بالكامل (انظر `FIREBASE_AUDIT.md`).
- واجهة Flutter: المحرك مكتوب ومختبر بـ `dart test`، لكن `flutter analyze/test` لم يُشغّل لأن البيئة
  aarch64 ولا يوجد إصدار Flutter رسمي لمعمارية ARM64 لينكس (انظر `TEST_RESULTS.md`).
- تطبيق Flutter يستدعي `/api/enterprise/*` عبر `EnterpriseAttendanceApi`؛ لم تُعدّل شاشات التطبيق القائمة في هذه المرحلة.
