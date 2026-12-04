# نتائج الاختبارات الفعلية

كل النتائج أدناه من تشغيل فعلي في بيئة التطوير (Ubuntu ARM64، Node 22، Dart 3.14.2). لم يُطبَّق
أي ترحيل على D1 الإنتاجي ولم يُنشر شيء.

## 1. الخلفية — `backend`

| الأمر | النتيجة |
|---|---|
| `npm test` | **56 اختباراً، 56 نجحت، 0 فشل، 0 تخطٍ** |
| `npm run check` (wrangler dry-run) | نجح؛ ربط D1/R2/DO/AI/BROWSER سليم |
| `node --import tsx scripts/generate-enterprise-fixtures.ts` | أعاد توليد العقود دون تغيير (idempotent) |

`npm test` يشغّل اختبارات JS القديمة ثم اختبارات المحرك (`test/enterprise/*.test.ts`) عبر `tsx`:

| ملف | ما يغطيه |
|---|---|
| `contract.test.ts` | مطابقة 20 سيناريو ذهبياً مع `expected.json` |
| `time.test.ts` | DST ربيع/خريف، دمشق، حل المناطق، تقريب، نافذة ليلية |
| `repository.test.ts` | ترحيل 0029 فعلي على D1-محول: منع تعديل/حذف الحدث الخام، منع تعارض الجداول، نسخ التقييم غير قابلة للتعديل، idempotency، تصحيحات |
| `service.test.ts` | تقييم الموظفين، ربط `legacyAssignment`، تقارير اليوم/الساعات |
| `api.test.ts` | الصلاحيات، رفض المستقبل، السبب الإلزامي لإعادة الحساب، حدود idempotency |
| `mirror.test.ts` | الكتابة المزدوجة من المسار القديم وعدم كسر المسار عند فشلها |

السيناريوهات الذهبية العشرون:

`same_day`, `overnight`, `rotation_24h`, `rotation_48h`, `rotation_72h`, `missing_checkout`,
`checkout_without_checkin`, `duplicate_checkin`, `late_arrival`, `early_leave`, `overtime`,
`split_shift`, `unpaid_break`, `leave_day`, `holiday_no_work`, `holiday_worked`,
`terminated_employee`, `schedule_change_preserves_past`, `dst_spring_nonexistent`,
`dst_fall_ambiguous`.

## 2. محرك Dart — `flutter-mobile-app`

| الأمر | النتيجة |
|---|---|
| `dart pub get` (في `tool/attendance_engine_verify`) | نجح |
| `dart test` | **24 اختباراً، 24 نجحت، 0 فشل، 0 تخطٍ** |

يشمل ذلك 20 سيناريو تكافؤاً كاملاً مع مخرجات TypeScript + 4 اختبارات زمنية إضافية
(فجوة DST، تكرار DST، دمشق، تطبيع).

| الأمر | النتيجة |
|---|---|
| `flutter analyze` | **لم يُشغَّل** |
| `flutter test` | **لم يُشغَّل** |

السبب الدقيق: بيئة التنفيذ `aarch64` ولا يوفر Flutter SDK رسمياً بناءً لينكس ARM64؛ تم تنزيل
`flutter_linux_3.35.5-stable.tar.xz` (x86_64) وفشل تنفيذ أداة Dart المضمنة. لذلك اقتصر التحقق على
Dart SDK المستقل (3.14.2 arm64) وعلى اختبار الحزمة النقية. هذا **ليس** بديلاً عن `flutter test`،
ويجب تشغيله على جهاز x86_64 أو macOS/Windows قبل الدمج.

## 3. الويب

| الأمر | النتيجة |
|---|---|
| `npm run typecheck` | نجح بلا أخطاء |
| `npm run lint` | 0 أخطاء؛ تحذير واحد قديم في `GlobalAttendanceReports.tsx` (ليس من هذا العمل) |
| `VITE_BASE_PATH=/ npm run build` | نجح؛ تحذير حجم حزم فقط |
| لقطة التقرير اليومي ومقارنتها بـ `main` | محتوى التقرير مطابق بكسلياً؛ الفرق الوحيد شريط التنقل لإضافة رابط «سجل الحركة» |

تفاصيل المقارنة البصرية في `BASELINE.md`.

## 4. ما لم يُختبر

| العنصر | السبب |
|---|---|
| D1 إنتاجي / ترحيل 0029 على الإنتاج | ممنوع دون موافقة صريحة من المالك |
| Firebase Emulator / Security Rules | لا يوجد Firebase في المشروع (انظر `FIREBASE_AUDIT.md`) |
| اختبار جهاز حقيقي (Android/iOS) | لا جهاز متصل بالجلسة |
| اختبار حمل / سيناريوهات فشل الشبكة | خارج نطاق هذه المرحلة |


## Update — 2026-12-05: latest PR and D1 recovery checks

| Check | Result |
|---|---|
| Web PR #204 Backend Check | **253/253 passed, 0 failed**; isolated migration/recovery check passed. [Run](https://github.com/AbuNizar963/Hadir/actions/runs/47439911907) |
| Web PR #204 Frontend CI | typecheck, lint and production build passed. [Run](https://github.com/AbuNizar963/Hadir/actions/runs/47439911879) |
| Web PR #204 security | CodeQL, Workflow Security Audit, Trivy, OSV, Secret Scanning and Dependency Review passed. [CodeQL](https://github.com/AbuNizar963/Hadir/actions/runs/47439913672) |
| Flutter PR #205 | `flutter analyze`, `flutter test`, cross-platform contract and isolated backend upgrade/recovery passed on the current SHA; Android/iOS builds were still running at this note. [Run](https://github.com/AbuNizar963/Hadir/actions/runs/47439915112) |
| Isolated D1 Time Travel | bookmark → mutate/delete/insert synthetic rows → restore → original rows verified; temporary DB deleted. No production data used. |

D1 SQL API does not permit `PRAGMA integrity_check` or `PRAGMA foreign_key_check` (returned `SQLITE_AUTH`); CI's SQLite recovery harness remains the evidence for those checks. R2 currently contains a bookmark manifest only, not a durable SQL export. Production/Stage D1 were not modified.
