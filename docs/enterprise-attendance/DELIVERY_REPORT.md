# تقرير التسليم النهائي — محرك الحضور والانصراف المؤسسي

**المستودع:** `AbuNizar963/Hadir` (خاص)
**التاريخ:** 2026-12-02
**النطاق:** تنفيذ متطلبات «مهمة.docx» فعلياً داخل المستودع، دون دمج أو نشر أو تعديل الإنتاج.

---

## 1. الملخص التنفيذي

أُنجز محرك حضور مؤسسي فعلي في فرعين تطوير مستقلين، كلٌّ بتقنيته الأصلية:

- **فرع الويب:** محرك TypeScript نقي + ترحيل D1 + واجهات `/api/enterprise/*` + صفحة إدارية جديدة + عقود ذهبية + وثائق.
- **فرع Flutter:** محرك Dart مطابق + حزمة تحقق مستقلة + نفس الخلفية المشتركة والعقود.

النتائج الفعلية: **56/56** اختبار خلفية في كل فرع، **24/24** اختبار Dart، نجاح typecheck/lint/build،
ومطابقة بصرية كاملة لمحتوى التقرير اليومي مع `main`. لم يُطبَّق أي ترحيل على D1 الإنتاجي ولم يُنشر شيء.

**اكتشاف مهم:** المشروع **ليس Firebase**؛ هو Cloudflare Workers + D1 + R2 + Durable Objects. لم تُضف
Firebase، وطُبّقت متطلبات الوثيقة على D1 (تفاصيل في `FIREBASE_AUDIT.md`).

---

## 2. الفروع وSHAs والـcommits

| الفرع | الأساس | SHA الأساس | SHA النهائي | commits |
|---|---|---|---|---|
| `feature/enterprise-attendance-engine-web` | `main` | `7357d77b6004f9e204d621f89db57ad3db0042f0` | `7e0405e99127acb08bbc20f77ae119d95621dbed` | [807ae0fa](https://github.com/AbuNizar963/Hadir/commit/807ae0fa) (backend)، [17cca21b](https://github.com/AbuNizar963/Hadir/commit/17cca21b) (web)، [c1394e40](https://github.com/AbuNizar963/Hadir/commit/c1394e40) (docs) |
| `feature/enterprise-attendance-engine-flutter` | `flutter-mobile-app` | `fb9fff2e84175521f57cc48098f460ea178fa3d9` | `414146d1dd0bde9a93b15e0008a9d06a706a7cdb` | [bb10cea4](https://github.com/AbuNizar963/Hadir/commit/bb10cea4) (backend)، [08119dee](https://github.com/AbuNizar963/Hadir/commit/08119dee) (flutter)، [7bae4118](https://github.com/AbuNizar963/Hadir/commit/7bae4118) (docs)، [414146d1](https://github.com/AbuNizar963/Hadir/commit/414146d1) (mirror coverage) |

> رؤوس PRs هي المرجع النهائي عند اختلاف SHA التوثيق: PR #154 على الرأس `d862e3f0`، وPR #155 على الرأس `414146d1`.

## 3. طلبات السحب (PRs)

| PR | الفرع | الأساس | الحالة | ملاحظة |
|---|---|---|---|---|
| [#154](https://github.com/AbuNizar963/Hadir/pull/154) | `feature/enterprise-attendance-engine-web` | `main` | مفتوح — **Draft** — `MERGEABLE` | لم يُدمج |
| [#155](https://github.com/AbuNizar963/Hadir/pull/155) | `feature/enterprise-attendance-engine-flutter` | `flutter-mobile-app` | مفتوح — **Draft** — `MERGEABLE` | لم يُدمج |

تم تشغيل Backend CI يدوياً ونجح على الفرعين: [web run 46935731830](https://github.com/AbuNizar963/Hadir/actions/runs/46935731830)
و[Flutter run 46938719503](https://github.com/AbuNizar963/Hadir/actions/runs/46938719503). شمل الفحص تثبيت
الحزم، `npm test`، والتحقق من حزمة Worker.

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
| `flutter analyze` | بيئة التنفيذ aarch64؛ لا يوجد Flutter SDK رسمي لينكس ARM64؛ نسخة x86_64 لم تعمل |
| `flutter test` | نفس السبب؛ `dart test` على الحزمة النقية لا يعوّض عنه |
| CI (GitHub Actions) | لم يبدأ أي run على الفرعين رغم مطابقة `paths`؛ لم يُحدَّد السبب من الجلسة |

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
2. **Flutter analyze/test غير مشغّلين** لسبب معماري (aarch64)؛ يجب تشغيلهما على x86_64 قبل الدمج.
3. **Frontend CI لم يُشغَّل آلياً**؛ Backend CI نجح على الفرعين، بينما بقي `typecheck/lint/build` تحققاً محلياً.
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
- تشغيل `flutter analyze/test` على بيئة x86_64 أو السماح بتعطيلهما مؤقتاً.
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
