# مصفوفة تتبع المتطلبات — Hadir

**تاريخ التدقيق:** 2026-12-03

هذه المصفوفة هي خط الأساس التنفيذي للمهمة الثالثة. لا تُستخدم حالة «مكتمل ومثبت» إلا عندما يوجد تنفيذ فعلي ودليل قابل لإعادة التشغيل. الحالات المسموح بها هي فقط: مكتمل ومثبت، منفذ جزئياً، غير منفذ، منفذ لكنه معطوب، متعذر مؤقتاً، لا ينطبق.

## 1. قواعد المستودع والتكامل

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| REP-001 | المهمتان 1 و2 و3 | الاستمرار على فرعي المتابعة دون دمج أو إنشاء فروع مكررة | PR #154/#155 مدمجان؛ فرعا المتابعة البديلان `fix/leave-lifecycle-and-route-integrity-web` و`fix/leave-lifecycle-and-route-integrity-flutter`، وPR #156/#157 مفتوحان | GitHub PR metadata وCI لكل SHA | منفذ جزئياً |
| REP-002 | المهمتان 1 و2 و3 | توحيد العقود وقواعد الأعمال بين Web وFlutter | `contracts/attendance/v1`, enterprise TS/Dart؛ 22 سيناريو تشمل المدفوع/غير المدفوع والليل | golden parity + 24/36/48/72/96/168h rotations + Backend/Flutter CI | منفذ جزئياً |
| REP-003 | المهمة 1 | الحفاظ على التقرير اليومي وPDF والتصدير | التقرير اليومي لم يتغير؛ baseline سطح المكتب وPDF موجودان، وأضيف التقاط 390×844 للعرض المحمول | desktop visual baseline + PDF؛ baseline المحمول لم يُعتمد بعد | منفذ جزئياً |
| REP-004 | المهمة 2 | مصفوفة تتبع شاملة لكل المتطلبات | هذا الملف | مراجعة مستقلة مقابل الوثيقتين | منفذ جزئياً |

## 2. الموظفون والموارد البشرية

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| HR-001 | المهمة 2 | إنشاء وتعديل وأرشفة الموظف | إنشاء HIRE/START؛ status transitions؛ transfer؛ archive/TERMINATE ضمن معاملات D1 | employee lifecycle gateway integration + scope source tests | منفذ جزئياً |
| HR-002 | المهمة 2 | ملف وظيفي وبيانات تعيين وحالة موظف | `employees` schema ومسارات workforce | اختبارات lifecycle | منفذ جزئياً |
| HR-003 | المهمة 2 | أقسام وفروع ومسميات وتسلسل إداري | migrations `0031`, `0032`, `0035` تنشئ أساس المؤسسة والفروع والأقسام؛ واجهات الإدارة والتحقق الكامل من التسلسل والسياسات ما زالت ناقصة | schema + cross-scope tests | منفذ جزئياً |
| HR-004 | المهمتان 1 و2 | سجل تغييرات الموظف والتعيينات المؤرخة | `employee_lifecycle_events`, migration `0037`, effective status in both employee directories; timeline events update status snapshot atomically | repository/API/gateway tests + Web/Flutter parity | منفذ جزئياً |
| HR-005 | المهمة 2 | المستندات والمرفقات وصلاحياتها | R2 avatar موجود؛ مرفقات HR غير مكتملة | security/integration tests | منفذ جزئياً |

## 3. الإجازات والأرصدة

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| LV-001 | المهمة 2 و3 | أنواع إجازات قابلة للإعداد | `backend/src/hr-leaves.ts`, `hr_leave_types`, `0030_hr_leave_foundation.sql` | API/schema test في `backend/test/enterprise/api.test.ts` | مكتمل ومثبت |
| LV-002 | المهمة 2 و3 | قواعد الاستحقاق والحدود والترحيل والتسوية | مسارا `accrue` و`rollover` خادميان مع سقف الترحيل، expiry/accrual ledger وidempotency؛ `leave-balance-scheduler.ts` مربوط بنافذة Cloudflare الشهرية ويستخدم timezone ومفاتيح ثابتة | اختبار الجدولة وإعادة التشغيل والنطاق `69/69`؛ تفعيل cron البعيد والنشر غير منفذين دون موافقة | منفذ جزئياً |
| LV-003 | المهمة 2 و3 | رصيد append-only وحركات مع السبب | `hr_leave_ledger` مع UNIQUE idempotency وtriggers append-only، واستهلاك/تسوية موثقين | transaction tests؛ اختبارات update/delete المباشرة ما زالت مطلوبة | منفذ جزئياً |
| LV-004 | المهمة 2 و3 و5 | طلب إجازة بدورة حياة كاملة | `backend/src/hr-leaves.ts`: إنشاء/قراءة/موافقة/رفض/إلغاء/تمديد/عودة مبكرة مع events وledger | `leave lifecycle supports cancellation extension and early return idempotently`؛ التعديل قبل الموافقة ومحرك الموافقات العام ما زالا مطلوبين | منفذ جزئياً |
| LV-005 | المهمة 2 و3 | مستندات الإجازة وحمايتها | Web/Flutter upload/download/delete؛ معاينة الصور؛ Web يعاين PDF عبر المتصفح، وFlutter ينزّله؛ مدير HR يعرض وينزّل؛ R2 expiry cleanup في كل cron مع retry آمن وmigration `0038`؛ مدة الاحتفاظ اختيارية عبر `HR_LEAVE_ATTACHMENT_RETENTION_DAYS` ولا تُفرض افتراضياً | attachment API + retention tests + UI CI؛ معاينة PDF داخل التطبيق ما زالت غير متاحة | منفذ جزئياً |
| LV-006 | المهمة 2 و3 و5 | الإلغاء والتعديل والتمديد والتقسيم | تعديل الطلب المعلّق؛ أزرار إدارة الإلغاء/التمديد/العودة المبكرة/التقسيم أضيفت في Web وFlutter، وأزيلت من واجهة الموظف لمنع تنفيذ صلاحيات محظورة | اختبارات دورة الحياة والتقسيم + CI | منفذ جزئياً |
| LV-007 | المهمة 2 و3 و5 | القطع والعودة المبكرة وإرجاع الرصيد مرة واحدة | `actual_return_at` و`effective_end_at` واستعادة ledger idempotent | اختبار دورة الحياة في `api.test.ts` على Web وFlutter | منفذ جزئياً |
| LV-008 | المهمة 2 و3 | منع التداخل والخصم المزدوج والطلبات المتزامنة | overlap check، idempotency للطلب، وledger consumption key | D1 tests تثبت retry وduplicate approval؛ اختبار concurrency الحقيقي ما زال مطلوباً | منفذ جزئياً |
| LV-009 | المهمة 2 | ربط الإجازة بالحضور دون اعتبارها غياباً | `attendance-engine.ts` يقرأ `requests` المعتمدة | API/attendance tests | منفذ جزئياً |

## 4. الأذونات والموافقات

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| PRM-001 | المهمة 2 و3 | إذن بوقت/ساعات/فترة وسبب ونوع | migration `0042_permission_time_intervals.sql`؛ جدول `request_time_intervals` منفصل عن جدول الطلبات القديم؛ API يقبل instant محدداً بإزاحة زمنية ويثبت المنطقة الزمنية للمؤسسة؛ واجهات Web وFlutter تعرض وقت البداية والنهاية | API tests للتحقق من التحويل الزمني، التواريخ المحلية، رفض الفترة الناقصة/المعكوسة والمنطقة الزمنية القديمة؛ pure interval tests | منفذ جزئياً |
| PRM-002 | المهمة 2 و3 | ربط الإذن بالحضور والتقارير ومنع التداخل | `attendance-engine.ts` يدمج الإذن الزمني مع إجازات HR بالساعات في اتحاد فترات واحد لتجنب الخصم المزدوج؛ يضبط بداية/نهاية المناوبة ويحتسب الدقائق المتوقعة والمنفذة؛ الإعفاء الكامل فقط عند تغطية المناوبة كلها؛ الطلبات القديمة date-range تحافظ على سلوكها؛ VIP auto attendance يحترم الحدود المعدلة؛ دقائق الإذن والإجازة الساعية وإجمالي الإعفاء أصبحت محفوظة في حقائق الحضور وتظهر في تقارير Web وFlutter وتصدير CSV/XLSX؛ ما زالت سياسات الأجر والخصم المالي والتداخل المتقدم والتحقق التشغيلي غير مكتملة | اختبارات حدود البداية والنهاية، الإذن الداخلي، الإجازة الساعية، تغطية المناوبة كاملة، تداخل الفترات والعبور لمنتصف الليل | منفذ جزئياً |
| APR-001 | المهمة 2 و3 | محرك موافقات متعدد المستويات/متوازٍ | `hr_leave_approvals` يدعم خطوات مرتبة قابلة للتهيئة، والتحقق من الدور والانتقال المرحلي والاعتماد النهائي | اختبار multi-level approval في `api.test.ts` | منفذ جزئياً |
| APR-002 | المهمة 2 و3 | تفويض وتصعيد وإرجاع للتعديل وسبب رفض | API التفويض والتصعيد للمالك والإرجاع للتعديل، وواجهات الإدارة في Web وFlutter؛ التدرج متعدد المستويات قابل للتوسعة، والإلغاء اليدوي للتفويض غير مكتمل | workflow tests تشمل active/expired delegation وescalation وreturn-for-edit | منفذ جزئياً |
| APR-003 | المهمة 2 و3 | منع تكرار القرار وتنفيذ الأثر مرتين | leave approval يتحقق من `pending` ويستخدم ledger idempotency؛ محرك الموافقات العام غير مكتمل | اختبار duplicate approval في `api.test.ts`؛ concurrency العام ما زال مطلوباً | منفذ جزئياً |
| APR-004 | المهمة 2 و3 | إشعارات دورة الطلب دون فقد العملية الأساسية | notifications موجودة وبعض المسارات تعكس الفشل | retry/queue tests | منفذ جزئياً |

## 5. الإعدادات والسياسات

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| SET-001 | المهمة 2 و3 | مركز إعدادات مصنف قابل للتحقق | `settings` key/value و`/api/settings` | settings API tests | منفذ جزئياً |
| SET-002 | المهمة 2 و3 | نطاق مؤسسة/فرع/قسم/موظف وeffective dates | `0031`, `0032`, `0035` مع فلترة نطاق الإجازات؛ الإدارة الكاملة للكيانات والسياسات المؤرخة العامة ما زالت مطلوبة | scope authorization tests + schema audit | منفذ جزئياً |
| SET-003 | المهمة 2 و3 | سجل تغييرات وrollback وصلاحيات وتأثير | migration `0040_settings_audit_log.sql` تضيف سجلاً append-only مع الفاعل والسبب والقيم السابقة/الجديدة؛ القيم الحساسة تُحجب؛ `GET /api/settings/history` للمالك/المدير؛ effective dating وrollback وإدارة الإصدارات ما زالت غير مكتملة | settings audit integration + append-only trigger tests؛ rollback/effective-date tests ما زالت مطلوبة | منفذ جزئياً |
| SET-004 | المهمة 1 و2 | timezone مركزي تاريخي وDST | `system-timezone`, `timezone_history`, enterprise time | DST and boundary tests | مكتمل ومثبت |
| SET-005 | المهمة 2 | إعدادات الإجازات والأذونات والموافقات تؤثر فعلياً | محرك الأذونات الزمنية يطبق حدود الفترة والمنطقة الزمنية على تقييم المناوبة؛ لا تزال سياسات الاستحقاق/الأجر والتدرج العام للموافقات وربط إعداداتها غير مكتملة | end-to-end tests وربط إعدادات السياسة المؤرخة | منفذ جزئياً |

## 6. الحضور والانصراف

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| ATT-001 | المهمة 1 و2 | raw append-only events وcorrections موثقة | `backend/src/enterprise/*`, migration 0029 | repository tests | مكتمل ومثبت |
| ATT-002 | المهمة 1 و2 | فصل calendar/shift/evaluation/payroll/employment periods | enterprise types/schedules/evaluation | 20 golden scenarios | مكتمل ومثبت |
| ATT-003 | المهمة 1 و2 | overnight و24/36/48/72 ساعة وsplit shifts | schedules/pairing/evaluation | golden scenarios | مكتمل ومثبت |
| ATT-004 | المهمة 1 و2 | DST والمناطق الزمنية وحدود اليوم المحلي | enterprise time/API events | Damascus boundary + DST tests | مكتمل ومثبت |
| ATT-005 | المهمة 2 | تغطية كل مسارات الإدخال اليدوي والإداري والتلقائي/VIP/AUTO_DIRECT/ADMIN_DIRECT والأجهزة | `entry.ts`, `workforce.ts`, automatic/admin commands, mirror؛ VIP automatic check-in/out يراعي فترات الإذن الزمنية | route-level parity tests + permission interval tests | منفذ جزئياً |
| ATT-006 | المهمة 1 و2 | المصدر والفاعل ووقت الحدث ووقت الاستلام وidempotency | raw event schema/mirror؛ `/api/system/timezone` يعيد `serverNow`؛ Flutter يزامن ساعة monotonic؛ migration `0039` يربط challenge بالحدث | repository/mirror/challenge replay tests | منفذ جزئياً |
| ATT-007 | المهمة 1 و2 | missing checkout وعدم اختلاق checkout | pairing/evaluation | golden scenario | مكتمل ومثبت |
| ATT-008 | المهمة 1 و2 | lifecycle للموظف وإعادة الحساب بسبب إلزامي وdiff | enterprise lifecycle/evaluation | repository/API tests | مكتمل ومثبت |
| ATT-009 | المهمة 1 و2 | منع فقد تسجيل الحضور عند انقطاع الاتصال بعد الإرسال | `attendance.challenge_id` فريد؛ إعادة الإرسال تعيد السجل الأصلي؛ Flutter يحفظ المحاولة غير المؤكدة في `flutter_secure_storage` ويزامنها عند عودة الاتصال، مع رفض challenge المنتهي إن لم يكن قد سُجل | challenge replay/unique index tests + Flutter transport tests | منفذ جزئياً |

## 7. التقارير والتجربة

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| RPT-001 | المهمة 1 و2 | التقرير اليومي بلا تغيير بصري | baseline images/PDF | pixel comparison | مكتمل ومثبت |
| RPT-002 | المهمة 2 | تقارير الإجازات والأذونات والأرصدة والقطع والتمديد | لا تزال تقارير HR الموحدة للأرصدة والحركات والأذونات والقطع والتمديد والتصدير غير مكتملة | report integration tests | غير منفذ |
| RPT-003 | المهمة 2 | PDF/Excel والطباعة والتحقق من الصلاحيات | أجزاء موجودة، نطاق HR غير مكتمل | export tests | منفذ جزئياً |
| UX-001 | المهمة 2 | دورة الموظف كاملة على Web وFlutter | إنشاء الطلب وعرض الأرصدة موجودان؛ عمليات ما بعد الاعتماد أصبحت في واجهات الإدارة، لكن سجل الحركات والمرفقات والتقارير وواجهات الأذونات ما زالت ناقصة | end-to-end cross-platform test | منفذ جزئياً |

## 8. الأمان والبيانات والبنية التحتية

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| SEC-001 | المهمة 1 و2 | server-side role checks وعزل بيانات الموظفين | Worker authorization وenterprise API | API authorization tests | منفذ جزئياً |
| SEC-002 | المهمة 2 | عزل المؤسسة/الفروع/الأقسام | أساس كيانات النطاق موجود في migrations `0031/0032/0035` وبعض فلاتر الإجازات؛ التغطية الشاملة لكل API وعمليات CRUD غير مثبتة | cross-scope tests | منفذ جزئياً |
| SEC-003 | المهمة 2 | audit كامل لكل عملية حساسة | `enterprise_audit_log` و`settings_audit_log` و`request_review_audit` append-only؛ قرار المراجعة ومراجعه وتوقيته يُحفظان ذرياً مع انتقال الطلب، وكذلك الطلبات التي ينشئها المدير بحالة موافق عليها؛ audit الإجازات والتفويضات وبقية العمليات الحساسة ما زال يحتاج تغطية موحدة | audit integrity + concurrent reviewer + migration compatibility tests؛ تغطية جميع العمليات الحساسة ما زالت مطلوبة | منفذ جزئياً |
| SEC-004 | المهمة 2 | مرفقات آمنة بروابط وصلاحيات وretention | مسارات R2 ومقيدة بالطلب والموظف موجودة؛ bucket منفصل وretention آلي واختبارات lifecycle غير مثبتة | R2 security + retention tests | منفذ جزئياً |
| INF-001 | المهمة 2 | فحص Cloudflare resources وQueues/KV/R2/D1 وخطة backup/restore | تم توثيق حالة D1 وبدأ اختبار SQLite محلي مع استعادة؛ لا يوجد حتى الآن إثبات استعادة فعلية إلى D1 معزولة أو backup/restore production drill | isolated D1 restore test | منفذ جزئياً |
| INF-002 | المهمتان 1 و2 | migrations قابلة للترقية والتراجع ومسار موحد | تم توحيد تسلسل `0027–0028` على فرع Flutter؛ migrations `0031/0032/0035` مطبقة مسبقاً على D1 ولا يجوز تكرارها؛ اختبار upgrade/restore المحلي يمر، وrollback الفعلي ما زال مطلوباً | migration parity + isolated upgrade/recovery test | منفذ جزئياً |
| INF-003 | المهمة 2 | نشر آمن وفحص post-deploy وخطة rollback | لم يتم النشر بناءً على شرط الموافقة | deployment checklist | متعذر مؤقتاً |

## 9. الاختبارات الرسمية الحالية

| المعرّف | الدليل | النتيجة |
|---|---|---|
| TST-001 | Web Frontend CI [47055671844](https://github.com/AbuNizar963/Hadir/actions/runs/47055671844) | مكتمل ومثبت على SHA `bb07a48d60a9f2d5e6e67116a51b8715ca50766a` |
| TST-002 | Web/Flutter Backend CI [47055671807](https://github.com/AbuNizar963/Hadir/actions/runs/47055671807), [47055680171](https://github.com/AbuNizar963/Hadir/actions/runs/47055680171) | مكتمل ومثبت — 187/187 tests لكل فرع، صفر فشل |
| TST-003 | Flutter run [47055680197](https://github.com/AbuNizar963/Hadir/actions/runs/47055680197) | Android build فشل مؤقتاً بسبب HTTP 429 من Maven Central؛ iOS unsigned build قيد التنفيذ وقت آخر فحص |
| TST-004 | Flutter iOS job في run 46952777031 أُلغي دون سجل قابل للقراءة | متعذر مؤقتاً |
| TST-005 | Local Flutter SDK على ARM64 | متعذر مؤقتاً؛ المرجع الرسمي هو CI |
| TST-006 | Firebase Emulator/Security Rules | لا ينطبق؛ المشروع Cloudflare Workers + D1 + R2 وليس Firebase |
| TST-007 | على أحدث رؤوس PR: Backend Web/Flutter 187/187 لكل فرع؛ Web typecheck/lint/production build وWorkflow validation ناجحة؛ Flutter analyze/tests وWorkflow validation ناجحة؛ Android APK متعثر بسبب Maven Central HTTP 429، وiOS ما زال قيد البناء | منفذ جزئياً |

## الأولويات التنفيذية التالية

1. توحيد عقد الطلبات ومسار التنفيذ بين Web وFlutter.
2. إضافة migration آمن مشترك بعد تثبيت خط migrations، دون تطبيق إنتاجي.
3. تنفيذ vertical slice للإجازات: catalog، policy، ledger، request lifecycle، approval، attendance integration.
4. تنفيذ early return/extension/cancellation/idempotency والاختبارات المتزامنة؛ تم تنفيذ الانتقالات الأساسية واختبارها، وتبقى اختبارات التزامن والتعديل/التقسيم.
5. بناء مركز settings مؤرخ ونطاقي وربطه فعلياً بالمحركات.
6. إكمال اختبارات الأمن والمرفقات والتكامل والتقارير.
7. إعادة تحقق iOS CI، ثم طلب موافقة الدمج فقط بعد إغلاق البنود الحرجة.


## Production rollout snapshot — 2026-12-02

This section records the live D1 state observed during the controlled rollout review. It is not permission to replay already-applied migrations.

- Remote D1 database `hadir` has migration records for `0031_leave_scope_foundation.sql`, `0032_admin_scope_foundation.sql`, and `0035_organizational_reference_model.sql`. These three migrations are already applied and MUST NOT be replayed.
- Pending migration files at review time: `0027_normalize_stale_open_daily_status.sql`, `0028_attendance_challenges.sql`, `0029_enterprise_attendance_engine.sql`, `0030_hr_leave_foundation.sql`, `0033_hr_leave_attachments.sql`, and `0034_hr_approval_delegation_escalation.sql`.
- The `attendance_challenges` table and its two indexes already exist in D1 from the earlier schema history. Migration 0028 uses `IF NOT EXISTS`; verify its exact schema before recording it as applied.
- Migration 0027 would normalize 47 derived daily-attendance rows currently marked `OPEN`; all 47 have a non-null `check_in_at`. No data was changed during this review.
- The organizational backfill currently shows 143 employees and 4 admin accounts assigned to `org-default`; a read-only `PRAGMA foreign_key_check` returned no violations.
- Cloudflare R2 has `hadir-d1-backups` in the EU jurisdiction and `hadir-profile-images` in the default jurisdiction. The EU backup bucket currently contains no objects; therefore no verified production backup exists yet. Separate report-archive and leave-attachment buckets are not present. The manual deployment workflow is configured to export D1, upload to the EU bucket, download and compare bytes before migrations.
- The live Worker currently exposes only `PROFILE_IMAGES`. Both candidate Wrangler configs now bind `REPORT_ARCHIVES` to `hadir-report-archives` and `LEAVE_ATTACHMENTS` to `hadir-leave-attachments`, each in EU jurisdiction; these bindings are not deployed to the live Worker.
- Cloudflare Pages preview configuration now explicitly allows `feature/enterprise-attendance-engine-web`. Production auto-deploy remains disabled until the release is approved.

Safe pending order after isolated validation: 0027, 0028, 0029, 0030, 0033, 0034. Do not replay 0031, 0032, or 0035. Migration 0033 depends on the `hr_leave_requests` table created by 0030. Record each migration only after its SQL has completed successfully and its postconditions have been checked.


### Migration history reconciliation

- The two active feature branches now contain the same 68 migration files with matching blob hashes. This includes the three previously production-applied migrations `0017_attendance_challenges.sql`, `0018_attendance_open_status.sql`, and `0020_attendance_exceptions.sql`, plus the restored `0007_location_dedup_no_temp.sql`.
- The Flutter copy of `0004_requests_compatibility.sql` was aligned with the production-compatible version that defines `start_date` and `end_date`; `0014_requests_date_columns.sql` adds the corresponding index.
- Three names in the live D1 migration ledger have no matching file in either active branch: `0002_employee_requests_notifications.sql`, `0007_add_auth_session_revoked_at.sql`, and `0015_employee_early_checkout_grace.sql`. The current schema effects appear represented by tracked migrations `0003_employee_requests_notifications.sql`, `0005_server_sessions.sql`, and `0021_employee_checkout_policy.sql`, respectively. Their exact historical SQL was not recoverable; do not fabricate or replay them.
- The live database's recorded history contains 65 entries. CI now runs a local SQLite partial-production migration/recovery scenario; it does not replay all 68 tracked migrations from a clean database and does not prove D1 restore.

- A clean-room attempt to replay every historical migration from an empty database failed at `0005_harden_device_rebind.sql`: tracked `0001_initial.sql` does not create `employees.device_fingerprint`, while live production contains that column. This is pre-existing migration-history drift. The current recovery test uses a synthetic SQLite fixture with representative legacy tables and applies the pending/partially-applied migration set; it is not a schema-only copy of production D1, not a real isolated D1 restore, and not a rollback drill. Clean-room bootstrap reproducibility remains technical debt.


## Latest engineering verification — 2026-12-03

- Web PR #154 remains open and draft; its latest verified frontend build, backend tests, and workflow validation passed. No merge or production deployment was performed.
- Flutter PR #155 remains open and draft. The current branch has shared Worker source aligned with Web. `flutter analyze`, `flutter test`, and the local SQLite recovery scenario passed on the immediately preceding Flutter CI run; final APK/iOS builds must be checked on the latest synchronized SHA.
- Backend test fixture now applies migration 0034 so delegation/escalation tests exercise the real schema. Both branch backend checks reported 81/81 tests passing before the final Worker-source synchronization; rerun checks are in progress on the synchronized SHA.
- Approval delegation now checks `starts_at` and `ends_at`; expired active delegations are marked expired and the pending approval is restored to its original approver. Tests cover active and expired delegation, escalation, and return-for-edit.
- Employee UIs no longer expose privileged lifecycle actions for approved leave. Manager UIs expose lifecycle actions and approval workflow controls on both platforms.
- GitHub Actions no longer runs a CI step that attempts to apply migrations to a remote D1 database or write to a remote R2 bucket. Migration recovery testing remains local SQLite and does not constitute proof of a real D1 restore.
- Production D1 was not modified during this work. Migrations 0031, 0032, and 0035 remain recorded as already applied and must not be replayed.
- Remaining critical gaps: hourly permission engine and attendance integration; HR reports and ledger UI; full organization/branch/department administration and cross-scope tests; attachment UI and retention lifecycle; real isolated D1 restore/rollback; final Android APK and iOS build verification.


### Infrastructure inventory correction — 2026-12-03

A jurisdiction-aware read-only inventory confirmed three EU buckets: `hadir-d1-backups`, `hadir-report-archives`, and `hadir-leave-attachments`; the default-jurisdiction bucket is `hadir-profile-images`. The backup bucket is currently empty, so no completed production backup is verified. The report and attachment buckets were created but remain unbound in the live Worker; the candidate configs bind them. The live Worker and production D1 were not changed during this inventory check.


### Cross-platform backend parity — 2026-12-03

- All 68 tracked migration files have identical paths and blob hashes across the two active feature branches.
- All 62 shared `backend/src` TypeScript/JavaScript files are identical by blob hash. Flutter retains three additional legacy modules that are not imported by the shared Worker entrypoint and were left in place rather than deleted without a separate cleanup review.
- The 12 backend test files are identical by blob hash.
- `backend/package-lock.json`, `backend/schema.sql`, `backend/package.json`, and `backend/wrangler.jsonc` are aligned across the feature branches.
- A formatting-only follow-up from the Flutter CI formatter was also mirrored to Web. The shared Worker gateway chain now starts from the same entrypoint and uses the same shared backend code on both branches.
- Separate EU R2 buckets are provisioned for backup, report archives, and leave attachments. The backup bucket is empty; no production backup object or verified restore exists yet.


---

## تصحيح الحالة التنفيذية بعد دمج PR #154 و#155 — 2026-12-03

> هذا الملحق هو المرجع الأحدث للحالة الفعلية، ويصحح أي أرقام أو حالات PR أو نشر أو نسخ احتياطية أقدم في هذا الملف. لا تُعدّ الحالات أدناه دليلاً على نشر الإنتاج.

### 1. حالة الفروع وطلبات السحب

- تم دمج PR #154 في `main` بالـ merge commit `a87686936142c0b1db8dd10af2bab06f255a8b80`.
- تم دمج PR #155 في `flutter-mobile-app` بالـ merge commit `fba3e345dfe4370bf7fecaa30fc3484e88c6e999`.
- إصلاحات المتابعة محفوظة في PR #156 للويب وPR #157 لـFlutter، وكلاهما يستهدف فرعه الأساسي الصحيح، ولا توجد تعديلات مباشرة على `main` أو `flutter-mobile-app`.
- آخر SHA موثق وقت هذا الملحق: Web `5d783c30c17acef8d97b47335977d01da292b75d`، Flutter `7addfed56099d834237bd78a61638c1ee9079356`.

### 2. دورة الإجازات وربطها بالحضور

- أضيفت migration `0036_hr_leave_completion.sql` لإضافة `completed_at` وفهرس الإكمال دون إعادة بناء جدول الطلبات أو تغيير قيد الحالات التاريخي.
- المهمة المجدولة تغلق طلبات الإجازة المعتمدة/الممددة بعد انتهاء مدتها مرة واحدة، وتسجل حدث إكمال idempotent. بسبب قيد CHECK التاريخي، تستخدم قاعدة البيانات الحالة `returned` مع `completed_at`؛ لذلك يجب على كل واجهة التفريق بين:
  - `completed_at` موجود: انتهت الإجازة طبيعياً.
  - `actual_return_at` موجود: عاد الموظف مبكراً.
  - `status='returned'` دون الاثنين: الطلب معاد للموظف للتعديل.
- أضيف مسار تعديل وإعادة إرسال الطلب المعاد للموظف في Web وFlutter، مع منع تعديل الطلب المكتمل أو الذي عاد منه الموظف مبكراً.
- رُبطت الإجازات اليومية المعتمدة بمحرك الحضور، وتظل مؤثرة بعد الإغلاق الطبيعي حتى لا تتحول إلى غياب عند إعادة الحساب.
- رُبطت الإجازات بالساعات بالفترات الزمنية الفعلية للمناوبة؛ تخفّض الدقائق المتوقعة، وتمنع احتساب التأخر/الانصراف المبكر عندما تغطي الإجازة بداية المناوبة أو نهايتها. تغطية المناوبة كلها تصنف إجازة كاملة، أما الإجازة الجزئية فلا تمحو الغياب عن الجزء غير المغطى.
- أضيفت معالجة توافقية للطلبات اليومية القديمة التي أرسلت حدود اليوم بصيغة UTC، حتى لا تمتد إجازة اليوم الواحد خطأً إلى اليوم المحلي التالي.
- واجهات طلب الإجازة في Web وFlutter تدعم إدخال وقت البداية والنهاية لأنواع الإجازات بالساعات، وتحول الوقت باستخدام المنطقة الزمنية للمؤسسة عبر `/api/system/timezone`.
- أضيفت اختبارات رجعية للإجازة اليومية بعد الإكمال، والإجازة بالساعات عند بداية/نهاية المناوبة، وبقاء الإجازة الساعية فعالة بعد الإكمال، ومنع امتداد الإجازة اليومية القديمة إلى اليوم التالي.

### 3. المرفقات والمسارات

- إصلاح حذف مرفق الإجازة: إذا فشل حذف كائن R2 لا يحذف النظام سجل المرفق من D1، ويعيد خطأ يسمح بإعادة المحاولة.
- أضيف مسار التحقق العام المحدود لبطاقة الموظف وسُجل مسار QR الذي كان مفقوداً.
- تدقيق روابط التنقل الثابتة في قوائم Web وFlutter التي تمت مراجعتها لم يُظهر مسارات غير مسجلة. هذا تدقيق للقوائم المحددة وليس اختباراً شاملاً لكل رابط ديناميكي في كل صفحة.
- لا يزال Worker الإنتاجي أقدم من الدمج: آخر deployment موثق هو `bc13069b-d231-4eb4-a5ff-9a87ff6a0900` بتاريخ `2026-12-03T00:11:41Z`. فحص مصدر Worker المنشور لم يجد معالجات HR/Enterprise الجديدة. لذلك قد تظهر أخطاء 404 لواجهات API في صفحات تعتمد على هذه الخدمات، حتى لو كان مسار صفحة React نفسه مسجلاً.

### 4. التحقق الآلي وقت هذا الملحق

- Backend Check على Web: 111 اختباراً ناجحاً من 111، مع نجاح فحص Worker bundle.
- Backend Check على Flutter: 111 اختباراً ناجحاً من 111، مع نجاح فحص Worker bundle.
- Web Typecheck وLint وProduction build نجحت على آخر تغيير واجهة الويب؛ فحص Frontend CI للـ SHA الأحدث كان جارياً.
- Android وiOS unsigned build على أحدث تغيير Flutter كانا قيد التنفيذ. لا يعني نجاح بناء APK أو iOS unsigned نشر التطبيق على المتاجر.
- ملفات Backend المشتركة التي تمت مراجعتها، بما فيها `hr-leaves.ts` و`hr-leave-completion.ts` و`enterprise/service.ts` و`enterprise/evaluation.ts` والاختبارات وmigration 0036، متطابقة بايتياً بين فرعي Web وFlutter.

### 5. قاعدة البيانات والنشر والنسخ الاحتياطية

- قاعدة D1 الإنتاجية: `hadir`. سجل migrations الذي تم التحقق منه في أحدث جولة يحتوي 71 اسماً؛ والمستودع يحتوي 68 ملف migration. ثلاثة أسماء تاريخية في السجل لا يقابلها ملف في الفرعين، ويجب عدم اختلاق ملفات بديلة أو إعادة تطبيقها.
- migrations `0027–0035` موثقة كمطبقة على الإنتاج. migration `0036` لم تُطبق على D1 الإنتاجية حتى وقت هذا الملحق.
- نُشرت Pages على `main` بعد دمج PR #154؛ آخر deployment إنتاجي موثق في هذه الجولة كان من SHA `a87686936142c0b1db8dd10af2bab06f255a8b80`.
- لم يُنشر Worker الجديد، ولم تُطبق migration 0036 على الإنتاج، ولم يُنفذ نشر تطبيقات المتاجر.
- يوجد سجل manifest سابق لنقطة استعادة/تصدير D1 المؤقت؛ لكن لم يتم إثبات وجود نسخة SQL دائمة في R2 أو تنفيذ استعادة فعلية ناجحة. رابط التصدير المؤقت لا يعد نسخة احتياطية دائمة.
- يجب تشغيل `.github/workflows/deploy-api.yml` يدوياً من فرع الإصلاح بعد التحقق من preflight؛ المسار مصمم لأخذ نسخة D1 إلى R2 والتحقق منها قبل تطبيق migrations ونشر Worker وفحوص الصحة. لا يُسمح بتجاوز هذه الخطوة أو اعتبار merge بديلاً عنها.

### 6. حالة محاور المهمات السبع

| المحور | الحالة بعد الإصلاحات الحالية | ما يزال مطلوباً |
|---|---|---|
| محرك الحضور | منفذ جزئياً مع ربط الإجازات اليومية والساعية | تحقق تشغيلي على D1/Worker بعد النشر، واختبارات أكثر لحالات المناوبات المتعددة والتداخل |
| الأذونات | منفذ جزئياً | محرك سياسة للأذونات وربط دورة الموافقة والتقارير والأرصدة |
| الهيكل المؤسسي | منفذ جزئياً | واجهات إدارة المؤسسات والفروع والأقسام والسياسات واختبارات عزل شاملة |
| دورة الإجازات | تحسن جوهرياً واختباراته الخادمية ناجحة | نشر migration/Worker، واستكمال دورة المرفقات والتقارير والاختبار التشغيلي |
| تقارير HR | غير مكتملة | تقارير الأرصدة والحركات والإجازات والأذونات والتصدير |
| الأمان والمرفقات والتزامن | منفذ جزئياً | واجهات رفع/عرض المرفقات، الاحتفاظ والتنظيف، واختبارات التزامن الفعلية |
| النسخ الاحتياطي والاستعادة والترقيات | منفذ جزئياً | اختبار استعادة SQLite معزول يثبت integrity/foreign keys/triggers/index؛ ما زالت نسخة SQL دائمة في R2 واستعادة من نسخة إنتاجية إلى D1 معزول مطلوبة |



### 7. متابعة تنفيذ وثيقة المهمة — دورة الموظف والمناوبات الممتدة

- أضيفت واجهتا GET/POST /api/enterprise/employees/:id/lifecycle لسجل دورة حياة الموظف المؤرخ؛ الكتابة للمالك/المدير فقط، والقراءة محكومة بنطاق الموظف، وكل حدث يتطلب سبباً ويُسجل في enterprise_audit_log.
- أضيفت دالة حل حالة الموظف حسب تاريخ المناوبة من employee_lifecycle_events، مع إبقاء employees.status fallback للموظفين الذين لم يبدأ لهم سجل تاريخي. أحداث النقل لا تغير الأهلية؛ التعليق/الإجازة الوظيفية/الإنهاء توقفها، والمباشرة/الاستئناف/العودة/إعادة التعيين تعيدها وفق التاريخ.
- أصبحت قائمة موظفي محرك الحضور تعرض الحالة السارية اليوم من سجل دورة الحياة، مع تحميل جماعي للأحداث لتجنب استعلام منفصل لكل موظف.
- تم توحيد ذلك مع قائمة الموظفين القديمة أيضاً؛ عند وجود جدول دورة الحياة تُعرض الحالة الفعلية المؤرخة، وعند عدم وجود ترحيل الجدول يستمر المسار القديم دون تعطيل.
- رُبط السجل بالعمليات القائمة أيضاً: إنشاء الموظف يسجل HIRE ثم START في معاملة واحدة، تعديل حالته يسجل SUSPEND/RESUME/REHIRE/TERMINATE، تغيير المؤسسة/الفرع/القسم/الموقع يسجل TRANSFER، والأرشفة تسجل TERMINATE مع إبطال الجلسات دون حذف السجل. فُرض نطاق المدير على الموظف الحالي والوجهة الجديدة عند النقل.
- إضافة حدث دورة الحياة من واجهة API تحدّث سجل الحدث ولقطة employees.status في D1 batch واحد؛ بذلك تستمر بوابات الدخول والحضور القديمة في احترام التعليق والإنهاء دون الاعتماد على قراءة سجل الأحداث في كل طلب.
- أضيفت migration 0037_employee_lifecycle_immutable.sql لمنع تعديل أو حذف سجل دورة الحياة، وربطها بمحول D1 الاختباري. لم تُطبق على الإنتاج.
- عند تقييم مناوبة موظف غير نشط، يُضاف EMPLOYEE_NOT_ACTIVE كاستثناء مانع، ولا يتحول عدم التسجيل إلى غياب غير مبرر.
- أضيفت اختبارات لخدمات دورة الحياة وواجهات API والعزل والصلاحيات وسجل التدقيق، و22 سيناريو عقدياً متطابقاً، واختبارات مناوبات 24/36/48/72/96/168 ساعة على TypeScript وFlutter، مع سيناريوهات الاستراحة المدفوعة/غير المدفوعة والعمل الليلي.
- تم تشديد isDateKey في TypeScript وDart لرفض التواريخ المستحيلة مثل 2026-02-30 بدلاً من قبول صيغة YYYY-MM-DD فقط.
- لا تزال هذه التغييرات بانتظار نجاح CI النهائي على أحدث SHA في كلا PR؛ ولا تعني إضافة migration أو فتح API أن Worker الإنتاجي أصبح يدعمها قبل النشر المصرح به.

## Update — 2026-12-03: hourly HR leave interval integration

- أصبح محرك الحالة اليومية يقرأ طلبات HR بالساعات المعتمدة/الممددة، وكذلك الطلبات التي أغلقت طبيعياً مع `completed_at`، كفترات فعلية؛ لا يحولها إلى إعفاء يوم كامل.
- تُدمج فترات HR hourly leave مع permission intervals قبل تعديل حدود المناوبة أو احتساب الدقائق، لتجنب خصم الدقائق مرتين عند تداخل النوعين.
- الإجازة الساعية التي تغطي المناوبة كاملة تصنف LEAVE؛ الإجازة الجزئية تخفض المتوقع فقط ولا تمحو الغياب عن بقية المناوبة. أوامر VIP التلقائية تحترم الإجازة الساعية والاعتماد اليومي الكامل.
- أضيف اختبار تكاملي يثبت أن الإجازة الساعية بعد الإكمال الطبيعي تبقى فعالة في يومها وتخفض المتوقع دون إلغاء غياب الجزء غير المغطى.

## Update — 2026-12-03: precise permission intervals and request review audit

- أُعيد تصميم migration `0041_requests_review_audit.sql` لتنشئ جدول تدقيق منفصلاً append-only بدلاً من إضافة أعمدة إلى جدول `requests` القديم؛ بذلك لا يحدث تعارض مع قواعد البيانات التي سبق أن أنشأت أعمدة المراجعة في migration `0004`، ولا تعتمد دورة الطلب على اختلاف المخطط التاريخي.
- يسجل `transitionPendingRequest` انتقال pending إلى approved/rejected وسجل المراجع والوقت داخل D1 batch واحدة. محاكاة D1 في الاختبارات تصفّ المعاملات المتزامنة مثل D1، واختبار المراجعين يثبت فوز مراجع واحد فقط. فشل الإشعار لا يعيد قرار المراجعة إلى pending بعد تسجيله.
- أضيفت migration `0042_permission_time_intervals.sql` وجدول `request_time_intervals` منفصل عن جدول `requests`؛ تحفظ الفترة كـ UTC instants مع اسم المنطقة الزمنية، وتبقى الطلبات القديمة ذات start_date/end_date متوافقة دون إعادة تفسيرها.
- تقبل واجهة الطلبات الجديدة وقت البداية والنهاية مع offset، وتتحقق من المنطقة الزمنية الحالية للمؤسسة قبل الحفظ. يُشتق نطاق التاريخ المحلي من الفترة الفعلية، وتُحفظ بيانات الطلب والفترة في D1 batch واحدة.
- أضيفت دالة نقية `permission-intervals.ts` لدمج الفترات المتداخلة/المتجاورة واحتساب التغطية الفعلية للمناوبة. لا يتحول الإذن الجزئي إلى حالة PERMISSION لليوم كله؛ إذن بداية المناوبة يعدّل حد الحضور، وإذن نهايتها يعدّل حد الانصراف، والإذن الداخلي يخفض الدقائق المتوقعة ويخصم من الدقائق المنفذة فقط عندما تسجل الحضور إحاطة كاملة بفترة الإذن. تغطية كامل المناوبة فقط تمنح إعفاءً كاملاً.
- تم ربط المنطق بمحرك الحضور وبأوامر VIP التلقائية، وإضافة واجهات إدخال/عرض الأذونات الزمنية في Web وFlutter. يظل الطلب legacy date-range كما هو لمن لم يحدّث تطبيقه.
- فحص توافق Worker أصبح يتطلب migrations `0041` و`0042` والجداول والمشغلات الجديدة، كما حُدّثت بوابات نشر API وFrontend؛ هذا تغيير في ملفات النشر فقط، ولم يتم تشغيل نشر أو تطبيق migrations على D1 الإنتاجية.
- الحالة تبقى «منفذ جزئياً» حتى تكتمل فحوص CI على أحدث SHA في كلا الفرعين، وتُستكمل تغطية المناوبات متعددة الأيام والتقارير وسياسات الأجر والتشغيل بعد النشر المصرح به.

## Update — 2026-12-03: settings audit and recompute policy hardening

- أضيفت migration `0040_settings_audit_log.sql` في `backend/migrations` و`backend/migrations-stage` على فرعي Web وFlutter، مع تطابق byte-for-byte.
- أصبحت كتابة `/api/settings` تسجل التغييرات الفعلية في `settings_audit_log` داخل D1 batch واحدة مع التحديث، وتمنع مشغلات append-only التعديل والحذف. القيم الحساسة لا تُحفظ في سجل التدقيق.
- أضيف `GET /api/settings/history` للمالك/المدير، وفحص توافق `hadir-api-0040` الذي يتحقق من الجدول ومشغلات الحماية؛ كما حُدّث فحص النشر اليدوي ليطلب capability `versioned-settings-audit-v1`.
- أزيل قبول سياسة احتساب يرسلها العميل من `/api/enterprise/evaluations/recompute`؛ يعاد الحساب بالسياسة الافتراضية الخادمية إلى أن يكتمل نموذج السياسات المؤرخ والمعتمد. أضيف اختبار يحاول تمرير سياسة مزورة ويتحقق من تجاهلها.
- التحقق: Web Backend CI نجح بـ `163/163`، وفحوص Web Frontend وWorkflow validation نجحت على SHA البرمجي السابق؛ Backend CI وWorkflow validation على Flutter نجحا بعد إصلاح اختبار جلسة الاختبار، بينما Android/iOS كانا قيد التنفيذ على SHA البرمجي السابق. تحديثات التوثيق اللاحقة لا تغيّر الشيفرة، لكنها تتطلب اكتمال إعادة CI على رؤوس الفروع الحالية.
- لم تُطبق migration `0040` على D1 الإنتاجية، ولم يُنشر Worker أو Pages، ولم يتغير أي إعداد أو بيانات إنتاجية. تبقى موافقة المالك وخطة النسخ الاحتياطي/الاستعادة مطلوبة قبل أي نشر.


## Update — 2026-12-03: early-return and split-leave attendance retention

- تم توحيد شرط صلاحية طلبات HR التي انتهت حالتها إلى `returned`: تُقرأ فقط عندما يكون `completed_at` أو `actual_return_at` موجوداً، مع فحص أعمدة المخطط قبل بناء الشرط حتى تبقى قواعد البيانات الأقدم متوافقة.
- يعتمد محرك الحضور والأوامر التلقائية الآن الشرط المشترك نفسه، ويستخدمان `COALESCE(effective_end_at, end_at)` حتى لا تُحتسب الفترة بعد العودة المبكرة أو بعد تقسيم الإجازة.
- أضيفت حالة `partially_cancelled` إلى استعلامات الإجازات الساعية واليومية حتى لا تضيع الفترة الأصلية المحتفظ بها بعد تقسيم الطلب.
- أضيفت تغطية تكاملية للعودة المبكرة تثبت أن الجزء قبل `actual_return_at` يبقى معفى، بينما تعود الدقائق بعده إلى المتوقع؛ كما توجد اختبارات منفصلة للاحتفاظ بالجزء الأول من الإجازة المقسمة ولتغطية المناوبة كاملة بإذن وإجازة ساعية معاً.
- تحقق CI على رؤوس PR الحالية: Web Backend 187/187، Flutter Backend 187/187، Web Frontend CI ناجح، وفحص Workflows ناجح على الفرعين. فحوص Flutter analyze والاختبارات نجحت؛ بناء Android تعثر عند تنزيل اعتماد Kotlin بسبب HTTP 429 من Maven Central، وبناء iOS غير الموقع ما زال جارياً في run `47055680197`.
- لا تزال حالات الإجازة والتقارير ضمن «منفذ جزئياً» حتى تكتمل تغطية التداخل والمناوبات الممتدة، وسياسات الأجر، والتقارير الموحدة، والتحقق التشغيلي بعد نشر مصرح به. لم يتم دمج PRs أو نشر Worker أو تطبيق migrations على D1 الإنتاجية.

## Latest CI and migration verification — 2026-12-03 (PR #156/#157)

This appendix supersedes the older CI status entries above where they report 187 tests, a temporary Android dependency failure, or an iOS build still running. It records the exact current PR heads checked on 2026-12-03.

- Web PR #156: head `02c32744b8abf4d15f71bf4ea49551fdf855afa4`, base `main`, open and Draft. [Backend Check run 47150022057](https://github.com/AbuNizar963/Hadir/actions/runs/47150022057), [Workflow validation run 47150022114](https://github.com/AbuNizar963/Hadir/actions/runs/47150022114), and [Frontend CI run 47150022573](https://github.com/AbuNizar963/Hadir/actions/runs/47150022573) all completed successfully. Frontend route verification, typecheck, lint, and production build all passed.
- Flutter PR #157: head `0967c6139ab8a403dcc929f49d1830e7a683757f`, base `flutter-mobile-app`, open and Draft. [Backend Check run 47150037939](https://github.com/AbuNizar963/Hadir/actions/runs/47150037939), [Workflow validation run 47150037643](https://github.com/AbuNizar963/Hadir/actions/runs/47150037643), and [Flutter App run 47150037879](https://github.com/AbuNizar963/Hadir/actions/runs/47150037879) all completed successfully.
- Both backend runs report 189 tests passed, zero failed, zero skipped, and zero todo. The isolated partial-production migration/recovery check also reports OK on both branches. This is a synthetic/local SQLite recovery test; it is not a real isolated Cloudflare D1 restore or rollback drill.
- Flutter CI reports `flutter analyze` with no issues, Flutter test suites passing (54 and 43 tests in the logged suites), successful Android debug and release APK builds with artifacts uploaded, and successful unsigned iOS build/package with its artifact uploaded. This does not constitute store publication or production deployment.
- Migration files `0036–0043` are now present in both `backend/migrations/` and `backend/migrations-stage/` on both branches, with the recovery test checking their parity and selected schema postconditions. The Cloudflare Stage D1 ledger was separately inspected read-only: it still ends at `0035_organizational_reference_model.sql`; the schema is missing several capabilities introduced by `0036–0043`. No Stage or Production D1 migrations were applied.
- Both PRs remain open, Draft, and unmerged. No Worker or Pages deployment was performed. In particular, do not infer that production APIs are available from source CI success. The real D1 backup/restore prerequisite and explicit deployment approval remain outstanding.
- Review metadata check found no submitted PR reviews, inline review threads, or discussion comments on either PR at the time of this check.

