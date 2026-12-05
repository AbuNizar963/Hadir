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

D1 SQL API does not permit `PRAGMA integrity_check` or `PRAGMA foreign_key_check` (returned `SQLITE_AUTH`); CI's SQLite recovery harness and the production backup workflow's local SQLite restore are the evidence for those checks. The EU R2 `hadir-d1-backups` namespace contains five SQL/manifest pairs; latest manifest records `restore_test: passed` (workflow run 47379211016). The default-jurisdiction namespace contains the bookmark manifest. No production/Stage D1 migrations were applied during this audit.


## Follow-up validation — 2026-12-05 (latest review branches)

- **PR #204 — long-shift Web fix:** ready for review, all Web/backend/security checks passed on `f7efed18552c1cbdc83a54a1c8f9941726e79d65`; Backend Check 253/253. Not merged.
- **PR #205 — long-shift Flutter fix:** ready for review, all Flutter App CI jobs passed on `79be6ca1b494712b713ee44384e64cced2717e8e`; `flutter analyze` and `flutter test` passed on Android/iOS, Android debug/release APKs and unsigned iOS bundle built and uploaded. Not merged.
- **PR #207 — durable Web replay:** ready for review, all checks passed on `2305528608ad9c0e263e64638283e0273bfcc558`; Backend Check 255/255 and Frontend CI (including the new local-store test) passed. Security scans and CodeQL passed. Not merged.
- **PR #208 — minimal replay contract on Flutter backend:** Backend Check 232/232 passed on `4f09c360e1a72f182a706628f4fb32bf83691d70`; Flutter App CI passed. Not merged.
- The first Secret Scanning attempt on an intermediate PR #207 SHA failed because Gitleaks received an invalid Git revision range during rapid head updates; the latest-head Secret Scanning run passed and reported no leak finding.
- Durable Web replay is implemented on PR #207: only challenge ID/type/device/time metadata is persisted; GPS and QR are never written to browser storage. The server reconstructs proof fields from its challenge row and continues to reject mismatched QR, incomplete GPS, or GPS outside the drift limit. Expired unconfirmed attempts are retained as `expired` and are not automatically accepted.
- **Still open:** permanent SQL export in R2 and a restore from that export; Stage/Production migration rollout and Worker/Pages deployment; approved visual/PDF/print acceptance baselines; and the remaining HR/payroll/approval policy decisions. No PR was merged and no production migration or deployment was performed.


## Correction — 2026-12-05: production R2 SQL backup exists

The EU-jurisdiction `hadir-d1-backups` bucket contains five SQL/manifest pairs. Latest manifest: `production/hadir-d1-20261204T164404Z-47379211016-9b10c7a2061d82d2bf6505c28c3305f81efa86e5.manifest.json`; size 15,830,706 bytes; SHA-256 `1a6d629be4a50d3be4d62513d3357fb040d7ab0962160a95b5e9f7fca9e3d641`; `restore_test: passed`. [Workflow run #47379211016](https://github.com/AbuNizar963/Hadir/actions/runs/47379211016) succeeded, including R2 byte comparison and local SQLite restore. The same run deployed the Worker before this session. The default-jurisdiction bucket with the same name contains only the older bookmark manifest. A remote D1 import into a second database remains unverified.

## Current-head verification — 2026-12-05

The entries above that describe older SHAs or jobs still running are historical snapshots. The following are the verified latest heads at this update:

| PR | Head SHA | Verified result |
|---|---|---|
| [#204 Web long-shift fix](https://github.com/AbuNizar963/Hadir/pull/204) | `f7efed18552c1cbdc83a54a1c8f9941726e79d65` | Backend 253/253; Frontend CI; CodeQL; Workflow Security Audit; Trivy; OSV; Secret Scanning; Dependency Review — all passed. |
| [#205 Flutter long-shift fix](https://github.com/AbuNizar963/Hadir/pull/205) | `79be6ca1b494712b713ee44384e64cced2717e8e` | Flutter App CI passed, including `flutter analyze`, `flutter test`, contract verification, Android debug/release builds and unsigned iOS build. No physical-device test is claimed. |
| [#207 Web durable replay](https://github.com/AbuNizar963/Hadir/pull/207) | `7e1047a92b9d7b3cf3bc4e88880315befe17a0a4` | Backend 255/255; Frontend CI and all listed security/CodeQL/workflow checks passed. |
| [#208 Flutter backend replay](https://github.com/AbuNizar963/Hadir/pull/208) | `4f09c360e1a72f182a706628f4fb32bf83691d70` | Backend 232/232 and Flutter App CI passed. |
| [#206 audit documentation](https://github.com/AbuNizar963/Hadir/pull/206) | `08931552e8f590967b607e652063aae7d85a333a` | Backend, Frontend, CodeQL, Trivy, OSV, Secret Scanning, Dependency Review and GitHub Actions Security Audit passed. |
| [#209 backup-only workflow](https://github.com/AbuNizar963/Hadir/pull/209) | `69d11dca65f96a7cf6a06d003fdd9dac35d4d8b4` | Backend Check, Frontend CI, Workflow Validation, CodeQL, Trivy, OSV, Secret Scanning, Dependency Review and GitHub Actions Security Audit passed. Safe-PR guard now permits only the two literal read-only/export D1 commands used by the gated backup workflow. |

PR #209's workflow is manual-only and has not been dispatched against production. The previously verified EU R2 SQL backup is from workflow run [47379211016](https://github.com/AbuNizar963/Hadir/actions/runs/47379211016); it is not a new backup created by PR #209. Remote restoration of that SQL dump into a second isolated D1 database remains unverified. No migration or deployment was performed during this update.


## Consolidated PR current-head verification — 2026-12-05

| PR | Head SHA | Checks verified |
|---|---|---|
| [#211 Web/main](https://github.com/AbuNizar963/Hadir/pull/211) | `aeb9d4bf0396331086147af400698b2b585d8c0c` | Backend Check, Frontend CI, CodeQL, Dependency Review, Secret Scanning, Trivy, OSV, Workflow Validation, GitHub Actions Security Audit — all successful. Backend and frontend runs: [47450888302](https://github.com/AbuNizar963/Hadir/actions/runs/47450888302), [47450888258](https://github.com/AbuNizar963/Hadir/actions/runs/47450888258); CodeQL: [47450888282](https://github.com/AbuNizar963/Hadir/actions/runs/47450888282). |
| [#212 Flutter](https://github.com/AbuNizar963/Hadir/pull/212) | `1fe5c8769376153293cd5338ae2011af12dc101c` | Backend Check and Flutter App CI successful, including Android/iOS analyze and tests, cross-platform contract, isolated backend recovery, Android debug/release APK builds, and unsigned iOS build. Runs: [47450893257](https://github.com/AbuNizar963/Hadir/actions/runs/47450893257), [47450893304](https://github.com/AbuNizar963/Hadir/actions/runs/47450893304). |

These are results for the consolidated heads before this documentation-only refresh; CI must rerun for the resulting updated PR #211 head. Only PR #211 and PR #212 remain open. No merge, production migration, backup dispatch, or deployment was performed by this consolidation work. The historical backup artifact is from the `Deploy Hadir API` workflow run [47379211016](https://github.com/AbuNizar963/Hadir/actions/runs/47379211016), not from PR #209's backup-only workflow. A remote SQL restore into a second isolated D1 database remains unverified.
