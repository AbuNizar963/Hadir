# مصفوفة تتبع المتطلبات — Hadir

**تاريخ التدقيق:** 2026-12-02

هذه المصفوفة هي خط الأساس التنفيذي للمهمة الثالثة. لا تُستخدم حالة «مكتمل ومثبت» إلا عندما يوجد تنفيذ فعلي ودليل قابل لإعادة التشغيل. الحالات المسموح بها هي فقط: مكتمل ومثبت، منفذ جزئياً، غير منفذ، منفذ لكنه معطوب، متعذر مؤقتاً، لا ينطبق.

## 1. قواعد المستودع والتكامل

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| REP-001 | المهمتان 1 و2 و3 | الاستمرار في فرعي التطوير وPR #154/#155 دون دمج أو فروع مكررة | الفرعان الحاليان، PR #154 و#155 | `gh pr view` و`git rev-parse HEAD` | مكتمل ومثبت |
| REP-002 | المهمتان 1 و2 و3 | توحيد العقود وقواعد الأعمال بين Web وFlutter | `contracts/attendance/v1`, enterprise TS/Dart | golden scenarios وBackend CI | منفذ جزئياً |
| REP-003 | المهمة 1 | الحفاظ على التقرير اليومي وPDF والتصدير | `docs/enterprise-attendance/baseline`, التقرير اليومي | visual baseline وPDF comparison | مكتمل ومثبت |
| REP-004 | المهمة 2 | مصفوفة تتبع شاملة لكل المتطلبات | هذا الملف | مراجعة مستقلة مقابل الوثيقتين | منفذ جزئياً |

## 2. الموظفون والموارد البشرية

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| HR-001 | المهمة 2 | إنشاء وتعديل وأرشفة الموظف | `backend/src/workforce.ts`, صفحات الموظفين | API integration + صلاحيات | منفذ جزئياً |
| HR-002 | المهمة 2 | ملف وظيفي وبيانات تعيين وحالة موظف | `employees` schema ومسارات workforce | اختبارات lifecycle | منفذ جزئياً |
| HR-003 | المهمة 2 | أقسام وفروع ومسميات وتسلسل إداري | لا توجد جداول نطاق مؤسسي موحدة حالياً | schema audit | غير منفذ |
| HR-004 | المهمتان 1 و2 | سجل تغييرات الموظف والتعيينات المؤرخة | `enterprise` lifecycle/schedule tables | repository tests | منفذ جزئياً |
| HR-005 | المهمة 2 | المستندات والمرفقات وصلاحياتها | R2 avatar موجود؛ مرفقات HR غير مكتملة | security/integration tests | منفذ جزئياً |

## 3. الإجازات والأرصدة

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| LV-001 | المهمة 2 و3 | أنواع إجازات قابلة للإعداد | `backend/src/hr-leaves.ts`, `hr_leave_types`, `0030_hr_leave_foundation.sql` | API/schema test في `backend/test/enterprise/api.test.ts` | مكتمل ومثبت |
| LV-002 | المهمة 2 و3 | قواعد الاستحقاق والحدود والترحيل والتسوية | مسارا `accrue` و`rollover` خادميان مع سقف الترحيل، expiry/accrual ledger وidempotency؛ `leave-balance-scheduler.ts` مربوط بنافذة Cloudflare الشهرية ويستخدم timezone ومفاتيح ثابتة | اختبار الجدولة وإعادة التشغيل والنطاق `69/69`؛ تفعيل cron البعيد والنشر غير منفذين دون موافقة | منفذ جزئياً |
| LV-003 | المهمة 2 و3 | رصيد append-only وحركات مع السبب | `hr_leave_ledger` مع UNIQUE idempotency وtriggers append-only، واستهلاك/تسوية موثقين | transaction tests؛ اختبارات update/delete المباشرة ما زالت مطلوبة | منفذ جزئياً |
| LV-004 | المهمة 2 و3 و5 | طلب إجازة بدورة حياة كاملة | `backend/src/hr-leaves.ts`: إنشاء/قراءة/موافقة/رفض/إلغاء/تمديد/عودة مبكرة مع events وledger | `leave lifecycle supports cancellation extension and early return idempotently`؛ التعديل قبل الموافقة ومحرك الموافقات العام ما زالا مطلوبين | منفذ جزئياً |
| LV-005 | المهمة 2 و3 | مستندات الإجازة وحمايتها | لا يوجد مسار مرفقات للإجازات | R2 authorization test | غير منفذ |
| LV-006 | المهمة 2 و3 و5 | الإلغاء والتعديل والتمديد والتقسيم | تعديل الطلب المعلّق وإلغاء وتمديد وتقسيم خادمي مع الحفاظ على مجموع الدقائق وإنشاء جزء فرعي؛ ربط أزرار الواجهة ما زال مطلوباً | اختبارات دورة الحياة والتقسيم 65/65 | منفذ جزئياً |
| LV-007 | المهمة 2 و3 و5 | القطع والعودة المبكرة وإرجاع الرصيد مرة واحدة | `actual_return_at` و`effective_end_at` واستعادة ledger idempotent | اختبار دورة الحياة في `api.test.ts` على Web وFlutter | منفذ جزئياً |
| LV-008 | المهمة 2 و3 | منع التداخل والخصم المزدوج والطلبات المتزامنة | overlap check، idempotency للطلب، وledger consumption key | D1 tests تثبت retry وduplicate approval؛ اختبار concurrency الحقيقي ما زال مطلوباً | منفذ جزئياً |
| LV-009 | المهمة 2 | ربط الإجازة بالحضور دون اعتبارها غياباً | `attendance-engine.ts` يقرأ `requests` المعتمدة | API/attendance tests | منفذ جزئياً |

## 4. الأذونات والموافقات

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| PRM-001 | المهمة 2 و3 | إذن بوقت/ساعات/فترة وسبب ونوع | `requests` يحفظ سبباً وتاريخاً فقط | API contract tests | منفذ جزئياً |
| PRM-002 | المهمة 2 و3 | ربط الإذن بالحضور والتقارير ومنع التداخل | قراءة permission موجودة في daily status؛ لا policy engine | integration tests | منفذ جزئياً |
| APR-001 | المهمة 2 و3 | محرك موافقات متعدد المستويات/متوازٍ | `hr_leave_approvals` يدعم خطوات مرتبة قابلة للتهيئة، والتحقق من الدور والانتقال المرحلي والاعتماد النهائي | اختبار multi-level approval في `api.test.ts` | منفذ جزئياً |
| APR-002 | المهمة 2 و3 | تفويض وتصعيد وإرجاع للتعديل وسبب رفض | لا يوجد تنفيذ | workflow tests | غير منفذ |
| APR-003 | المهمة 2 و3 | منع تكرار القرار وتنفيذ الأثر مرتين | leave approval يتحقق من `pending` ويستخدم ledger idempotency؛ محرك الموافقات العام غير مكتمل | اختبار duplicate approval في `api.test.ts`؛ concurrency العام ما زال مطلوباً | منفذ جزئياً |
| APR-004 | المهمة 2 و3 | إشعارات دورة الطلب دون فقد العملية الأساسية | notifications موجودة وبعض المسارات تعكس الفشل | retry/queue tests | منفذ جزئياً |

## 5. الإعدادات والسياسات

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| SET-001 | المهمة 2 و3 | مركز إعدادات مصنف قابل للتحقق | `settings` key/value و`/api/settings` | settings API tests | منفذ جزئياً |
| SET-002 | المهمة 2 و3 | نطاق مؤسسة/فرع/قسم/موظف وeffective dates | `0031_leave_scope_foundation.sql` و`0032_admin_scope_foundation.sql` مع فلترة الموظف والمدير لأنواع الإجازات وطلبات الإنشاء؛ السياسات المؤرخة العامة ما زالت مطلوبة | scope authorization tests 66/66 و67/67 | منفذ جزئياً |
| SET-003 | المهمة 2 و3 | سجل تغييرات وrollback وصلاحيات وتأثير | لا يوجد settings audit/version model كامل | audit tests | غير منفذ |
| SET-004 | المهمة 1 و2 | timezone مركزي تاريخي وDST | `system-timezone`, `timezone_history`, enterprise time | DST and boundary tests | مكتمل ومثبت |
| SET-005 | المهمة 2 | إعدادات الإجازات والأذونات والموافقات تؤثر فعلياً | لا توجد engines لهذه السياسات | end-to-end tests | غير منفذ |

## 6. الحضور والانصراف

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| ATT-001 | المهمة 1 و2 | raw append-only events وcorrections موثقة | `backend/src/enterprise/*`, migration 0029 | repository tests | مكتمل ومثبت |
| ATT-002 | المهمة 1 و2 | فصل calendar/shift/evaluation/payroll/employment periods | enterprise types/schedules/evaluation | 20 golden scenarios | مكتمل ومثبت |
| ATT-003 | المهمة 1 و2 | overnight و24/36/48/72 ساعة وsplit shifts | schedules/pairing/evaluation | golden scenarios | مكتمل ومثبت |
| ATT-004 | المهمة 1 و2 | DST والمناطق الزمنية وحدود اليوم المحلي | enterprise time/API events | Damascus boundary + DST tests | مكتمل ومثبت |
| ATT-005 | المهمة 2 | تغطية كل مسارات الإدخال اليدوي والإداري والتلقائي/VIP/AUTO_DIRECT/ADMIN_DIRECT والأجهزة | `entry.ts`, `workforce.ts`, automatic/admin commands, mirror | route-level parity tests | منفذ جزئياً |
| ATT-006 | المهمة 1 و2 | المصدر والفاعل ووقت الحدث ووقت الاستلام وidempotency | raw event schema/mirror | repository/mirror tests | منفذ جزئياً |
| ATT-007 | المهمة 1 و2 | missing checkout وعدم اختلاق checkout | pairing/evaluation | golden scenario | مكتمل ومثبت |
| ATT-008 | المهمة 1 و2 | lifecycle للموظف وإعادة الحساب بسبب إلزامي وdiff | enterprise lifecycle/evaluation | repository/API tests | مكتمل ومثبت |

## 7. التقارير والتجربة

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| RPT-001 | المهمة 1 و2 | التقرير اليومي بلا تغيير بصري | baseline images/PDF | pixel comparison | مكتمل ومثبت |
| RPT-002 | المهمة 2 | تقارير الإجازات والأذونات والأرصدة والقطع والتمديد | لا توجد محركات/تقارير مكتملة لهذه النطاقات | report integration tests | غير منفذ |
| RPT-003 | المهمة 2 | PDF/Excel والطباعة والتحقق من الصلاحيات | أجزاء موجودة، نطاق HR غير مكتمل | export tests | منفذ جزئياً |
| UX-001 | المهمة 2 | دورة الموظف كاملة على Web وFlutter | طلبات بسيطة فقط؛ لا leave ledger UI | end-to-end cross-platform test | منفذ جزئياً |

## 8. الأمان والبيانات والبنية التحتية

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| SEC-001 | المهمة 1 و2 | server-side role checks وعزل بيانات الموظفين | Worker authorization وenterprise API | API authorization tests | منفذ جزئياً |
| SEC-002 | المهمة 2 | عزل المؤسسة/الفروع/الأقسام | لا يوجد نموذج نطاق موحد | cross-scope tests | غير منفذ |
| SEC-003 | المهمة 2 | audit كامل لكل عملية حساسة | enterprise audit جزئي؛ leave/settings غير مكتمل | audit integrity tests | منفذ جزئياً |
| SEC-004 | المهمة 2 | مرفقات آمنة بروابط وصلاحيات وretention | avatar R2 فقط | R2 security tests | منفذ جزئياً |
| INF-001 | المهمة 2 | فحص Cloudflare resources وQueues/KV/R2/D1 وخطة backup/restore | لا يوجد اختبار استعادة موثق أو نشر إنتاجي | isolated restore test | متعذر مؤقتاً |
| INF-002 | المهمتان 1 و2 | migrations قابلة للترقية والتراجع ومسار موحد | migrations 0029/0030/0031 متطابقة SHA بين Web وFlutter؛ اختبار upgrade/rollback المعزول ما زال مطلوباً | hashes + isolated D1 upgrade tests | منفذ جزئياً |
| INF-003 | المهمة 2 | نشر آمن وفحص post-deploy وخطة rollback | لم يتم النشر بناءً على شرط الموافقة | deployment checklist | متعذر مؤقتاً |

## 9. الاختبارات الرسمية الحالية

| المعرّف | الدليل | النتيجة |
|---|---|---|
| TST-001 | Web Frontend CI [46941421803](https://github.com/AbuNizar963/Hadir/actions/runs/46941421803) | مكتمل ومثبت |
| TST-002 | Web Backend CI [46941436761](https://github.com/AbuNizar963/Hadir/actions/runs/46941436761) | مكتمل ومثبت |
| TST-003 | Flutter run [46952777031](https://github.com/AbuNizar963/Hadir/actions/runs/46952777031) — analyze/test/Android build/artifacts | مكتمل ومثبت |
| TST-004 | Flutter iOS job في run 46952777031 أُلغي دون سجل قابل للقراءة | متعذر مؤقتاً |
| TST-005 | Local Flutter SDK على ARM64 | متعذر مؤقتاً؛ المرجع الرسمي هو CI |
| TST-006 | Firebase Emulator/Security Rules | لا ينطبق؛ المشروع Cloudflare Workers + D1 + R2 وليس Firebase |
| TST-007 | Backend المحلي بعد المهمة السادسة: Web وFlutter `npm test` — 68/68 لكل فرع؛ Web `typecheck/lint/build` قيد التحقق؛ Flutter analyze/build CI غير مكتمل على آخر SHA | منفذ جزئياً |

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
- A private EU R2 bucket, `hadir-d1-backups`, has been created. The manual production deployment workflow now exports the full D1 schema and data to this bucket, downloads the object back, and verifies it byte-for-byte before applying migrations. This production backup step has not yet run; migrations remain blocked until the backup verification succeeds.
- The live Worker currently exposes `PROFILE_IMAGES` but not `REPORT_ARCHIVES`; the candidate Wrangler config declares `REPORT_ARCHIVES` against the same R2 bucket. Validate the binding and bucket separation before deploying the Worker.
- Cloudflare Pages preview configuration now explicitly allows `feature/enterprise-attendance-engine-web`. Production auto-deploy remains disabled until the release is approved.

Safe pending order after isolated validation: 0027, 0028, 0029, 0030, 0033, 0034. Do not replay 0031, 0032, or 0035. Migration 0033 depends on the `hr_leave_requests` table created by 0030. Record each migration only after its SQL has completed successfully and its postconditions have been checked.


### Migration history reconciliation

- The two active feature branches now contain the same 68 migration files with matching blob hashes. This includes the three previously production-applied migrations `0017_attendance_challenges.sql`, `0018_attendance_open_status.sql`, and `0020_attendance_exceptions.sql`, plus the restored `0007_location_dedup_no_temp.sql`.
- The Flutter copy of `0004_requests_compatibility.sql` was aligned with the production-compatible version that defines `start_date` and `end_date`; `0014_requests_date_columns.sql` adds the corresponding index.
- Three names in the live D1 migration ledger have no matching file in either active branch: `0002_employee_requests_notifications.sql`, `0007_add_auth_session_revoked_at.sql`, and `0015_employee_early_checkout_grace.sql`. The current schema effects appear represented by tracked migrations `0003_employee_requests_notifications.sql`, `0005_server_sessions.sql`, and `0021_employee_checkout_policy.sql`, respectively. Their exact historical SQL was not recoverable; do not fabricate or replay them.
- The live database's recorded history contains 65 entries. A fresh isolated migration run is being added to CI to validate the complete tracked 68-file chain before production rollout.

- A clean-room attempt to replay every historical migration from an empty D1 failed at `0005_harden_device_rebind.sql`: the current tracked `0001_initial.sql` does not create `employees.device_fingerprint`, while the live production schema contains that column. This is pre-existing migration-history drift. The rollout staging test therefore starts from a schema-only snapshot of live D1 and applies only the six pending production migrations; clean-room bootstrap reproducibility remains a separate technical-debt item.
- The isolated D1 test database is separate from production and is configured to validate the live-schema upgrade path. It does not contain production employee data.
