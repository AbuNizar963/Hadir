# نتائج الاختبارات الفعلية — فرع Flutter

## 1. محرك Dart

| الأمر | النتيجة |
|---|---|
| `dart pub get` في `tool/attendance_engine_verify` | نجح |
| `dart test` | **24 اختباراً، 24 نجحت، 0 فشل، 0 تخطٍ** |

يغطي 20 سيناريو تكافؤاً كاملاً مع `contracts/attendance/v1/expected.json` + 4 اختبارات زمنية
(فجوة DST، تكرار DST، دمشق، التطبيع).

## 2. الخلفية المشتركة (نسخة فرع Flutter)

| الأمر | النتيجة |
|---|---|
| `npm test` | **56 اختباراً، 56 نجحت، 0 فشل** |
| `npm run check` (wrangler dry-run) | نجح |
| [Backend CI run 46935739886](https://github.com/AbuNizar963/Hadir/actions/runs/46935739886) | **نجح**؛ install + npm test + Worker bundle |

بعد المراجعة، أصبحت الكتابة المزدوجة تغطي مسارات الموظف اليدوي، الإدراج التلقائي VIP/AUTO،
والإدراج الإداري المباشر عبر `entry.ts` و`workforce.ts`، مع الحفاظ على السلوك best-effort.

## 3. ما لم يُشغَّل

| الأمر | السبب |
|---|---|
| `flutter analyze` | بيئة التنفيذ aarch64 ولا يوجد إصدار Flutter SDK رسمي لينكس ARM64؛ تنزيل نسخة x86_64 لم يعمل |
| `flutter test` | نفس السبب؛ اختبار الحزمة النقية بـ `dart test` لا يعوّض عنه |
| اختبار جهاز Android/iOS | لا جهاز متصل بالجلسة |

يجب تشغيل `flutter analyze` و`flutter test` على جهاز x86_64 قبل أي دمج.
