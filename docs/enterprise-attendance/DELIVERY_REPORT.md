# تقرير التسليم النهائي — محرك الحضور والانصراف المؤسسي

**المستودع:** `AbuNizar963/Hadir` (خاص)
**التاريخ:** 2026-12-02
**النطاق:** تنفيذ متطلبات «مهمة.docx» فعلياً داخل المستودع، دون دمج أو نشر أو تعديل الإنتاج.

---

## 1. الملخص التنفيذي

أُنجز محرك حضور مؤسسي فعلي في فرعين تطوير مستقلين، كلٌّ بتقنيته الأصلية:

- **فرع الويب:** محرك TypeScript نقي + ترحيل D1 + واجهات `/api/enterprise/*` + صفحة إدارية جديدة + عقود ذهبية + وثائق.
- **فرع Flutter:** محرك Dart مطابق + حزمة تحقق مستقلة + نفس الخلفية المشتركة والعقود.

النتائج الفعلية: **57/57** اختبار خلفية في كل فرع، **24/24** اختبار Dart، نجاح typecheck/lint/build،
ونجاح Flutter CI في التحليل والاختبارات وبناء Android debug/release ورفع artifact في run 46952777031.
ما زال تحقق iOS غير مكتمل لأن job أُلغي دون سجل قابل للقراءة؛ لذلك لم يُعلن اكتمال PR #155.
لم يُطبَّق أي ترحيل على D1 الإنتاجي ولم يُنشر شيء.

**اكتشاف مهم:** المشروع **ليس Firebase**؛ هو Cloudflare Workers + D1 + R2 + Durable Objects. لم تُضف
Firebase، وطُبّقت متطلبات الوثيقة على D1 (تفاصيل في `FIREBASE_AUDIT.md`).

---

## 2. الفروع وSHAs والـcommits

| الفرع | الأساس | SHA الأساس | SHA النهائي | commits |
|---|---|---|---|---|
| `feature/enterprise-attendance-engine-web` | `main` | `7357d77b6004f9e204d621f89db57ad3db0042f0` | `7e0405e99127acb08bbc20f77ae119d95621dbed` | [807ae0fa](https://github.com/AbuNizar963/Hadir/commit/807ae0fa) (backend)، [17cca21b](https://github.com/AbuNizar963/Hadir/commit/17cca21b) (web)، [c1394e40](https://github.com/AbuNizar963/Hadir/commit/c1394e40) (docs) |
| `feature/enterprise-attendance-engine-flutter` | `flutter-mobile-app` | `fb9fff2e84175521f57cc48098f460ea178fa3d9` | `230eba3f` | [414146d1](https://github.com/AbuNizar963/Hadir/commit/414146d1) (mirror coverage)، [7c915bd6](https://github.com/AbuNizar963/Hadir/commit/7c915bd6) (CI dependencies)، [be0a6079](https://github.com/AbuNizar963/Hadir/commit/be0a6079) (package imports)، [2c23c3ea](https://github.com/AbuNizar963/Hadir/commit/2c23c3ea) (scoped lint)، [7ac35c48](https://github.com/AbuNizar963/Hadir/commit/7ac35c48) (runner cleanup)، [230eba3f](https://github.com/AbuNizar963/Hadir/commit/230eba3f) (sequential APK builds) |

> رؤوس PRs هي المرجع النهائي عند اختلاف SHA التوثيق: PR #154 على الرأس `d862e3f0`، وPR #155 على الرأس `414146d1`.

## 3. طلبات السحب (PRs)

| PR | الفرع | الأساس | الحالة | ملاحظة |
|---|---|---|---|---|
| [#154](https://github.com/AbuNizar963/Hadir/pull/154) | `feature/enterprise-attendance-engine-web` | `main` | مفتوح — **Draft** — `MERGEABLE` | لم يُدمج |
| [#155](https://github.com/AbuNizar963/Hadir/pull/155) | `feature/enterprise-attendance-engine-flutter` | `flutter-mobile-app` | مفتوح — **Draft** — `MERGEABLE` | لم يُدمج |

نجح Web Frontend CI [46941421803](https://github.com/AbuNizar963/Hadir/actions/runs/46941421803)
وWeb Backend CI [46941436761](https://github.com/AbuNizar963/Hadir/actions/runs/46941436761).
في Flutter، نجح Android validation بالكامل في [46952777031](https://github.com/AbuNizar963/Hadir/actions/runs/46952777031)
بما فيه `flutter analyze` و`flutter test` وبناء ورفع APKs. أُلغي iOS job في التشغيل نفسه دون سجل قابل للقراءة.
التشغيل [46946389436](https://github.com/AbuNizar963/Hadir/actions/runs/46946389436) أثبت نجاح analyze/test وبناء iOS،
لكنه فشل في artifact quota، وفشل Android فيه بسبب نفاد مساحة runner؛ عولج مسار Android لاحقاً.

---

## 4. الملفات المتغيرة وأسبابها

### 4.1 فرع الويب (44 ملفاً، +8971/−1)

| الملف | السبب |
|---|---|
| `backend/migrations/0029_enterprise_attendance_engine.sql` | مخطط D1: أحداث خام إلحاق فقط، تصحيحات، جداول مؤرخة بمنع التعارض، مناطق تاريخية، نسخ تقييم غير قابلة للتعديل، دورة حياة، تدقيق |
| `backend/src/enterprise/types.ts` | عقد البيانات والإصدارات والسياسة الافتراضية |
| `backend/src/enterprise/time.ts` | IANA/DST، ambiguous→earliest، nonexistent→forward، نافذة ليلية، عطلات، تقريب |
| `backend/src/enterprise/schedules.ts` | توسيع الجداول المؤرخة، 24/36/48/72 ساعة، مقاطع متعددة |
| `backend/src/enterprise/pairing.ts` | إقران داخل المناوبة، تكرار دخول، خروج بلا دخول، مناوبة مفتوحة/متأخرة |
| `backend/src/enterprise/evaluation.ts` | مجدول/فعلي/متوقع/مقدّر/معتمد/قابل للدفع + إضافي/ليلي/عطلة |
| `backend/src/enterprise/reports.ts` | تقارير الحركة/حالة اليوم/المناوبات/الساعات |
| `backend/src/enterprise/corrections.ts` | تطبيق التصحيحات (VOID/AMEND) على القراءة |
| `backend/src/enterprise/repository.ts` | طبقة D1: إدخال idempotent، تصحيحات، جداول، مناطق، تقييمات مُصدّرة |
| `backend/src/enterprise/service.ts` | تقييم الموظفين وربط `legacyAssignment` والتقارير |
| `backend/src/enterprise/api.ts` | واجهات HTTP والصلاحيات ورفض المستقبل والسبب الإلزامي |
| `backend/src/enterprise/mirror.ts` | كتابة مزدوجة best-effort من المسار القديم |
| `backend/src/app.ts` | ربط `handleEnterpriseApi` قبل fallback القديم |
| `backend/src/attendance-engine-commands.ts` | استدعاء المرآة بعد نجاح إدراج الحضور القديم |
| `backend/package.json` + `package-lock.json` | `tsx` لتشغيل اختبارات TS، وسكربت `test:enterprise` |
| `backend/scripts/generate-enterprise-fixtures.ts` | توليد `expected.json` من المحرك |
| `backend/test/enterprise/*` | 8 ملفات اختبار + محول D1 فوق `node:sqlite` + harness |
| `contracts/attendance/v1/{scenarios,expected}.json` | 20 سيناريو ذهبياً ومخرجاتها المولّدة |
| `src/lib/backend.ts` | تصدير `backendGet` |
| `src/lib/enterpriseAttendance.ts` | عميل تقارير المحرك |
| `src/pages/EnterpriseAttendance.tsx` | صفحة `/manager/attendance-ledger` (إضافية) |
| `src/App.tsx`, `ManagerLayout.tsx` | مسار الصفحة ورابط التنقل (دون مساس بالتقرير اليومي) |
| `docs/enterprise-attendance/*` | المعمارية، العقد، تدقيق Firebase، النتائج، Baseline، هذا التقرير |
| `docs/.../baseline/*` | لقطات قبل/بعد + PDF + صفحة السجل |
| `scripts/visual-baseline/*` | سكربت التقاط قابل للتشغيل |

### 4.2 فرع Flutter (42 ملفاً، +10910/−4)

| الملف | السبب |
|---|---|
| `lib/core/attendance_engine/{models,time,schedules,pairing,evaluation,engine,api}.dart` | محرك Dart مطابق + عميل API |
| `tool/attendance_engine_verify/*` | حزمة تحقق مستقلة: 20 سيناريو تكافؤ + DST (24 اختباراً) |
| `contracts/attendance/v1/*` | نسخة العقود نفسها |
| `backend/*` | نسخة مشتركة من المحرك والترحيل والاختبارات، مع ربط `/api/enterprise/*` ومرآة إدراج الحضور اليدوي |
| `.gitignore` | استثناء `backend/node_modules/` |
| `docs/enterprise-attendance/*` | وثائق الفرع ونتائج اختباره |

---

## 5. المعمارية قبل/بعد ومصدر الحقيقة

**قبل:** جدول `attendance` مسطح بلا نسخ أو تصحيحات، جدول الموظف يحمل الجدول مباشرة، منطقة زمنية واحدة،
منطق احتساب موزّع بين الواجهة والخلفية، ولا فصل بين اليوم التقويمي والمناوبة.

**بعد:** أحداث خام إلحاق فقط ← تصحيحات موثقة ← جداول مؤرخة ومناطق IANA تاريخية ← إقران داخل المناوبة
← تقييم موحّد بإصدارات ونسخ غير قابلة للتعديل ← تقارير للويب وFlutter. المسار القديم يعمل كما هو،
وتُكتب نسخة منه إلى السجل الخام best-effort.

**مصدر الحقيقة:**

1. الحدث الخام في `raw_time_events` (لا تعديل صامت).
2. الإسناد المجدول المؤرخ في `schedule_assignments` (لا إعادة تفسير للماضي).
3. المنطقة الزمنية التاريخية في `timezone_history`.
4. النسخة النشطة في `attendance_evaluations` (مع diff وسبب ومسار تدقيق).
5. طلبات `requests` المعتمدة لإلغاء الغياب/تفسير الانصراف.

---

## 6. القواعد المطبقة (ملخص)

- UTC مطلق للتخزين، عرض محلي IANA؛ DST: ambiguous→الأقرب سابقاً، nonexistent→تقديم بفارق الفجوة + تحذير.
- إقران داخل المناوبة؛ دخول مكرر = أول دخول + `DUPLICATE_CHECK_IN`؛ خروج بلا دخول =
  `CHECK_OUT_WITHOUT_CHECK_IN`؛ مناوبة بلا خروج تبقى مفتوحة ولا يُخترع خروج.
- مناوبات 24/36/48/72 ساعة وليلية ومتعددة الأيام تُحسب على بداية المناوبة مع أيامها التقويمية.
- سياسة افتراضية: سماحية تأخير 10 د، إضافي 15 د (حد أقصى 240)، نافذة ليل 22:00–06:00، بلا تقريب.
- المستقبل (>5 دقائق) مرفوض إلا ADMIN/IMPORT؛ idempotency 8–200 حرف؛ `terminated` لا يُقيَّم.
- إعادة الحساب: مالك/مدير + سبب إلزامي + نسخة جديدة + diff.

---

## 7. نتائج أوامر الاختبار (تشغيل فعلي)

| # | الأمر | البيئة | النتيجة |
|---|---|---|---|
| 1 | `cd backend && npm test` (فرع الويب) | Node 22 | **56 نجحت / 0 فشل / 0 تخطٍ** |
| 2 | `cd backend && npm run check` (فرع الويب) | wrangler 4 | **نجح** (dry-run، الروابط سليمة) |
| 3 | `cd backend && npm test` (فرع Flutter) | Node 22 | **56 نجحت / 0 فشل / 0 تخطٍ** |
| 4 | `cd backend && npm run check` (فرع Flutter) | wrangler 4 | **نجح** |
| 5 | `dart test` في `tool/attendance_engine_verify` | Dart 3.14.2 | **24 نجحت / 0 فشل / 0 تخطٍ** |
| 6 | `npm run typecheck` | tsc | **نجح بلا أخطاء** |
| 7 | `npm run lint` | ESLint | **0 أخطاء**، تحذير قديم واحد في `GlobalAttendanceReports.tsx` (ليس من هذا العمل) |
| 8 | `VITE_BASE_PATH=/ npm run build` | Vite 5 | **نجح**؛ تحذير حجم حزم فقط |
| 9 | `node --import tsx scripts/generate-enterprise-fixtures.ts` | tsx | أعاد التوليد دون تغيير |

### 7.1 اختبارات معطلة وسببها

| الأمر | السبب |
|---|---|
| `flutter analyze` محلياً | بيئة التنفيذ aarch64؛ لا يوجد Flutter SDK رسمي لينكس ARM64. تم تشغيله رسمياً ونجح في CI. |
| `flutter test` محلياً | نفس السبب؛ `dart test` على الحزمة النقية لا يعوّض عنه. تم تشغيله رسمياً ونجح في CI. |
| iOS artifact في CI | job أُلغي في آخر تشغيل دون سجل متاح؛ لا يجوز اعتباره ناجحاً حتى إعادة تحقق مستقلة. |

---

## 8. Firebase / Emulator / Security Rules

| الفحص | النتيجة |
|---|---|
| وجود Firebase (ملفات/حزم/SDK) | **لا يوجد** |
| Emulator | **لم يُشغَّل** — لا Firebase في المشروع |
| Security Rules | **لا Firestore**؛ البديل: صلاحيات Worker + قيود D1 + triggers |
| اختبارات الحماية | `repository.test.ts` يثبت منع تعديل/حذف الحدث الخام والتقييمات ومنع تعارض الجداول؛ `api.test.ts` يثبت الصلاحيات ورفض المستقبل والسبب الإلزامي |
| المنصة الفعلية | Cloudflare Workers + D1 + R2 + Durable Objects + AI + Browser Run |

التفاصيل في `FIREBASE_AUDIT.md`.

---

## 9. مقارنة التقرير اليومي وPDF

- تم بناء `main` والفرع بنفس الإعدادات واعتراض كل `/api/**` ببيانات ثابتة (6 موظفين بحالات مختلفة).
- **لقطة `main`:** `baseline/daily-report-before.png`
- **لقطة الفرع:** `baseline/daily-report-after.png`
- **PDF:** `baseline/daily-report-baseline.pdf` (A4، صفحة واحدة)
- **صفحة السجل الجديدة:** `baseline/enterprise-ledger.png`

نتيجة المقارنة البكسلية لعنصر `<main>` (1152×1480):

- 15,805 بكسل مختلف (≈0.93%)، كلها داخل شريط التنقل (y 83–153) بسبب رابط «سجل الحركة».
- **محتوى التقرير اليومي مطابق تماماً** (صفر فرق تحت y=180).
- لم يُعدّل `GlobalAttendanceReports.tsx` ولا أنماط الطباعة/PDF.

---

## 10. الحالات المختبَرة

| الحالة | السيناريو/الاختبار | النتيجة |
|---|---|---|
| يوم عادي | `same_day` | ناجح |
| مناوبة ليلية | `overnight` | ناجح (تُنسب لبداية المناوبة) |
| 24 ساعة | `rotation_24h` | ناجح |
| 48 ساعة | `rotation_48h` | ناجح |
| 72 ساعة | `rotation_72h` | ناجح |
| Missing Check-out | `missing_checkout` | ناجح (مناوبة مفتوحة، لا خروج مخترع) |
| خروج بلا دخول | `checkout_without_checkin` | ناجح |
| دخول مكرر | `duplicate_checkin` | ناجح (أول دخول + استثناء) |
| تأخير / انصراف مبكر / إضافي | `late_arrival` / `early_leave` / `overtime` | ناجح |
| مناوبة مقسمة / استراحة غير مدفوعة | `split_shift` / `unpaid_break` | ناجح |
| إجازة / عطلة بلا عمل / عمل في عطلة | `leave_day` / `holiday_no_work` / `holiday_worked` | ناجح |
| موظف منتهي | `terminated_employee` | ناجح (`EMPLOYEE_NOT_ACTIVE`) |
| تغيير جدول يحفظ الماضي | `schedule_change_preserves_past` | ناجح |
| DST ربيع/خريف | `dst_spring_nonexistent` / `dst_fall_ambiguous` | ناجح |
| VIP / AUTO | `mirror.test.ts` | ناجح (المصدر يُحفظ، إدراج مرة واحدة) |
| idempotency | `repository.test.ts` | ناجح |
| منع التعديل/الحذف/التعارض | `repository.test.ts` | ناجح |

---

## 11. النقاط غير المكتملة والمخاطر

1. **ترحيل الإنتاج غير مطبَّق** (بقرار): 0029 جاهز لكنه يحتاج موافقة المالك وبيئة معاينة أولاً.
2. **Flutter iOS CI غير محسوم**: analyze/test وبناء iOS ثبت نجاحها في run سابق، لكن artifact quota ثم إلغاء job لاحق يمنعان إعلان النجاح النهائي.
3. **التحقق المحلي لـFlutter غير ممكن** بسبب aarch64؛ المرجع الرسمي هو GitHub CI، وAndroid تحقق بنجاح في run 46952777031.
4. **تباعد خلفية الفرعين:** فرع Flutter متأخر في ترقيم الترحيلات (0020 مقابل 0029)؛ 0029 لا يتعارض رقمياً،
   لكن توحيد خط الترحيلات قبل التطبيق على قاعدة مشتركة ضروري.
5. **المرآة في فرع Flutter أصبحت تغطي** الإدراج اليدوي، والتلقائي VIP/AUTO، والإدراج الإداري المباشر في
   `entry.ts` و`workforce.ts`، مع بقاء جميع عمليات المرآة best-effort.
6. **Baseline بصري مبني على بيانات وهمية**، وليس لقطة من الإنتاج؛ كافٍ لإثبات عدم تغير التصميم،
   لكنه ليس اختبار قبول إنتاجي.
7. **لا اختبار على جهاز/قاعدة D1 حقيقية**؛ اختبارات D1 على محول `node:sqlite` يطبق الترحيل الحقيقي.

## 12. قرارات تحتاج موافقة المالك

- تطبيق ترحيل `0029` على بيئة معاينة D1 ثم الإنتاج.
- دمج PR #154 و/أو #155 (كلٌّ في أساسه) أو إبقاؤهما للمراجعة.
- إعادة تشغيل iOS CI على runner سليم والحصول على artifact ناجح قبل اعتماد PR #155.
- توحيد ترقيم الترحيلات بين `main` و`flutter-mobile-app`.
- أي تغيير بصري مستقبلي على التقرير اليومي (ممنوع حالياً بلا موافقة).

---

## 13. تأكيدات صريحة

- ✅ لم يُدمج أي PR، ولم يُدفع مباشرة إلى `main` أو `flutter-mobile-app`.
- ✅ `origin/main` ما زال `7357d77b6004f9e204d621f89db57ad3db0042f0`.
- ✅ `origin/flutter-mobile-app` ما زال `fb9fff2e84175521f57cc48098f460ea178fa3d9`.
- ✅ لم يُنشر أي Worker أو تطبيق، ولم تُعدّل بيانات أو إعدادات الإنتاج.
- ✅ لم يُطبَّق أي ترحيل على D1 الإنتاجي.
- ✅ لم يتغير التصميم المرئي للتقرير اليومي.


## Update — 2026-12-05: long-shift regression and isolated D1 recovery

- The Web and Flutter audit branches now include a parity fix for open rotations longer than the default policy limit. The limit is measured from the scheduled end for long scheduled rotations, preventing premature `OVERDUE_OPEN_SHIFT` classification. Regression tests cover 96h/168h and exact 24h/72h escalation boundaries. No daily-report, PDF or print code was changed.
- [PR #204](https://github.com/AbuNizar963/Hadir/pull/204) is ready for review, unmerged; Web CI is green on `f7efed18552c1cbdc83a54a1c8f9941726e79d65`, including 253/253 backend tests, frontend build and security checks.
- [PR #205](https://github.com/AbuNizar963/Hadir/pull/205) remains draft, unmerged. Flutter analyze/test, cross-platform contract and isolated migration/recovery checks passed; Android and iOS build jobs were still running at the time of this note.
- A temporary isolated EU D1 database with synthetic data passed a real Cloudflare D1 Time Travel restore: after mutation/deletion/insertion, restoring to the saved bookmark returned the original rows. The temporary database was deleted. Production D1 was not restored or modified.
- The EU-jurisdiction R2 `hadir-d1-backups` namespace contains five SQL/manifest pairs. The latest SQL object is 15,830,706 bytes with SHA-256 `1a6d629be4a50d3be4d62513d3357fb040d7ab0962160a95b5e9f7fca9e3d641`; manifest `restore_test: passed`. GitHub Actions run [47379211016](https://github.com/AbuNizar963/Hadir/actions/runs/47379211016) completed the backup export/upload/download/byte-compare/local-SQLite-restore step and then deployed the Worker with successful post-deployment checks. This was a previous deployment, not performed during this session. The default-jurisdiction namespace with the same bucket name contains only the bookmark manifest.
- Current read-only migration ledgers: Production `0046`, Stage `0035`, existing restore-isolated database `0036`. No migrations were applied to any of them.
- Remaining work includes durable Web replay after reload, offline/online conflict handling, permanent SQL backup/restore, approved Stage/Production rollout, and remaining partial HR/payroll/approval and visual regression items. No PR was merged and no Worker/Pages deployment was performed.


## Follow-up validation — 2026-12-05 (latest review branches)

- **PR #204 — long-shift Web fix:** ready for review, all Web/backend/security checks passed on `f7efed18552c1cbdc83a54a1c8f9941726e79d65`; Backend Check 253/253. Not merged.
- **PR #205 — long-shift Flutter fix:** ready for review, all Flutter App CI jobs passed on `79be6ca1b494712b713ee44384e64cced2717e8e`; `flutter analyze` and `flutter test` passed on Android/iOS, Android debug/release APKs and unsigned iOS bundle built and uploaded. Not merged.
- **PR #207 — durable Web replay:** ready for review, all checks passed on `2305528608ad9c0e263e64638283e0273bfcc558`; Backend Check 255/255 and Frontend CI (including the new local-store test) passed. Security scans and CodeQL passed. Not merged.
- **PR #208 — minimal replay contract on Flutter backend:** Backend Check 232/232 passed on `4f09c360e1a72f182a706628f4fb32bf83691d70`; Flutter App CI passed. Not merged.
- The first Secret Scanning attempt on an intermediate PR #207 SHA failed because Gitleaks received an invalid Git revision range during rapid head updates; the latest-head Secret Scanning run passed and reported no leak finding.
- Durable Web replay is implemented on PR #207: only challenge ID/type/device/time metadata is persisted; GPS and QR are never written to browser storage. The server reconstructs proof fields from its challenge row and continues to reject mismatched QR, incomplete GPS, or GPS outside the drift limit. Expired unconfirmed attempts are retained as `expired` and are not automatically accepted.
- **Still open:** permanent SQL export in R2 and a restore from that export; Stage/Production migration rollout and Worker/Pages deployment; approved visual/PDF/print acceptance baselines; and the remaining HR/payroll/approval policy decisions. No PR was merged and no production migration or deployment was performed.


## Correction — 2026-12-05: R2 and prior production deployment

The earlier note that R2 contained only a bookmark referred to the default-jurisdiction namespace. The EU-jurisdiction `hadir-d1-backups` namespace contains five SQL/manifest pairs. The latest pair is associated with successful **Deploy Hadir API** workflow run [47379211016](https://github.com/AbuNizar963/Hadir/actions/runs/47379211016) (`.github/workflows/deploy-api.yml`); its manifest reports `restore_test: passed`, and the run confirms R2 byte comparison and local SQLite restore. The same historical deployment run then verified production prerequisites and deployed the Worker on 2026-12-04, before this consolidation work. It was not the backup-only workflow introduced separately by PR #209. The current session did not deploy. A separate remote D1 import of the production SQL export remains unverified; PR #209 adds a backup-only workflow and has not been run.

## Consolidated pull-request verification — 2026-12-05

- Web/backend/documentation/backup changes are consolidated in [PR #211](https://github.com/AbuNizar963/Hadir/pull/211), targeting `main` at `aeb9d4bf0396331086147af400698b2b585d8c0c` before this documentation refresh.
- Flutter application and its required backend challenge contract are consolidated in [PR #212](https://github.com/AbuNizar963/Hadir/pull/212), targeting `flutter-mobile-app` at `1fe5c8769376153293cd5338ae2011af12dc101c`.
- At the recorded check, PR #211 Backend, Frontend, CodeQL, Dependency Review, Secret Scanning, Trivy, OSV, Workflow Validation and GitHub Actions Security Audit all passed. PR #212 Backend Check and Flutter App CI passed, including Android analyze/tests/APK builds and iOS analyze/tests/unsigned build.
- Earlier PRs #204–#210 were closed as superseded after their changes were consolidated. Only #211 and #212 remain open. Neither consolidated PR has been merged; no deployment or migration was triggered by this consolidation.


## تصحيح توثيقي — 2026-12-05 (الرؤوس الموحدة الحالية)

يصحح هذا الملحق فقرة "Consolidated pull-request verification" أعلاه، التي كانت تسجل رأس Web سابقاً.

- PR #211 يستهدف `main` من `integration/main-consolidated`. الرأس قبل تحديث التوثيق: `2099f9453c43bc02c7a390a9c4588dd9964a6276`. أضيف بعد ذلك تحديث مصفوفة التتبع في commit `620b66e57e675b4ccb9048565a6e68c9f3fe262b`؛ يجب اعتماد CI لهذا الرأس الأحدث قبل الدمج.
- PR #212 يستهدف `flutter-mobile-app` من `integration/flutter-consolidated`، الرأس `1fe5c8769376153293cd5338ae2011af12dc101c`. جميع وظائف Backend Check وFlutter App CI نجحت على هذا الرأس، بما فيها Android/iOS analyze وtest، وبناء Android debug/release وiOS unsigned bundle.
- CI على رأس PR #211 السابق لتحديث التوثيق: Backend Check وFrontend CI وCodeQL وTrivy وOSV وSecret Scanning وDependency Review وWorkflow Validation وGitHub Actions Security Audit كلها نجحت.
- تم التحقق من أن #204–#210 مغلقة بعد نقل التغييرات ذات الصلة إلى طلبي السحب الموحدين؛ البحث الحي عن الطلبات المفتوحة يعرض #211 و#212 فقط.
- لم يحدث دمج أو نشر أو تطبيق migrations على D1 الإنتاجي. لم يُشغّل workflow النسخ الاحتياطي اليدوي على الإنتاج.


## أحدث تحقق بعد إصلاح تكافؤ pairing — 2026-12-05

- PR #211: `integration/main-consolidated` إلى `main`، الرأس البرمجي `89bd10f165d243e618cbacf579534bcf2bf61976`. Backend 259/259 وجميع Frontend/security/workflow checks نجحت.
- PR #212: `integration/flutter-consolidated` إلى `flutter-mobile-app`، الرأس `270f977a0aecadeff53252361c9a0cbb95d7ed64`. Backend 236/236؛ Android/iOS analyze وtest واختبار العقد المشترك نجحت، بينما Android APK وiOS unsigned build كانا قيد التنفيذ عند إعداد هذا التحديث.
- تم توحيد ملف Backend `enterprise/pairing.ts` وملف اختبار مدة المناوبة بين الفرعين، وإضافة اختبارات لحدود نافذة الانصراف في TypeScript وDart. هذا إصلاح تكافؤ محدد، وليس إثباتاً لاكتمال كل متطلبات المحرك أو payroll.
- لا تزال الاستعادة من SQL backup إلى D1 بعيدة ثانية غير مثبتة، ولا تزال متطلبات payroll/approval ومسارات الحضور كافة والbaseline البصري للهاتف وPDF/الطباعة وRTL جزئية.
- PR #211 و#212 هما طلبي السحب المفتوحان الوحيدان. لم يحدث دمج أو نشر أو تطبيق migrations إنتاجية، ولم يُشغّل backup workflow على الإنتاج.
