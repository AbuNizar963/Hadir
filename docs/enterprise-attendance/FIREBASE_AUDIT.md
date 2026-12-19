# تدقيق Firebase / Cloudflare

## الخلاصة

**لا يوجد Firebase في مستودع Hadir ولا في تطبيقه.** وثيقة المتطلبات تفترض Firestore وEmulator
وSecurity Rules، لكن التدقيق الفعلي على الفرعين (`main` و`flutter-mobile-app`) يثبت أن المنصة
مبنية بالكامل على Cloudflare. لذلك لم تُضف أي خدمة Firebase، وطُبّقت متطلبات الوثيقة الوظيفية
على البديل الفعلي (D1 + Triggers + Migrations) مع توثيق التعادل في الجدول أدناه.

أعيد التحقق أيضاً على فرعي المتابعة `fix/leave-lifecycle-and-route-integrity-web` و`fix/leave-lifecycle-and-route-integrity-flutter`؛ لا توجد حزم Firebase أو استدعاءات `initializeApp` أو ملفات إعداد Firebase جديدة. اختبارات D1 تستخدم SQLite المحلي مع migrations الفعلية، لذلك يظل Firebase Emulator وFirestore Security Rules غير منطبقين، ولا تُضاف Firebase لمجرد إكمال بند الاختبار.

## أدلة التدقيق

| الفحص | النتيجة |
|---|---|
| ملفات `firebase.json` / `.firebaserc` / `firestore.rules` | غير موجودة |
| حزم `firebase`, `firebase-admin`, `@firebase/*` في `package.json` (الويب والخلفية) | غير موجودة |
| مراجع Firebase في الشيفرة | لا شيء عدا تعليق في `backend/src/enterprise/types.ts` يقول إن الوحدة خالية من استيرادات Cloudflare/Firebase لتكون قابلة للنقل |
| `backend/wrangler.jsonc` | يثبت D1 (`DB`)، R2 (`PROFILE_IMAGES`, `REPORT_ARCHIVES`)، Durable Objects (`REALTIME`)، Workers AI (`AI`)، Browser Run (`BROWSER`)، Cron Triggers |
| عنوان API | مصدره `shared/deployment-origins.mjs`؛ المتصفح يستخدم وسيط Pages من نفس النطاق، والتطبيقات الأصلية يمكنها الاتصال بالـWorker مباشرة |
| قاعدة البيانات | D1 `hadir` بترحيلات SQL في `backend/migrations/` |
| تطبيق Flutter | يستدعي نفس Worker REST API؛ لا SDK سحابي آخر |

## تعادل المتطلبات

| مطلب الوثيقة (Firebase) | البديل المنفَّذ (Cloudflare) | الملف |
|---|---|---|
| Firestore collections | جداول D1 مع قيود ومفاتيح | `backend/migrations/0029_enterprise_attendance_engine.sql` |
| Security Rules | تحقق الطلب في Worker + صلاحيات الأدوار + قيود SQL | `backend/src/enterprise/api.ts`, `repository.ts` |
| Cloud Functions / Triggers | منطق Worker + D1 Triggers (منع التعديل/الحذف/التعارض) | `backend/src/app.ts`, الترحيل 0029 |
| Firebase Emulator | محول D1 فوق `node:sqlite` يطبّق الترحيل الحقيقي في الاختبارات | `backend/test/enterprise/d1.ts` |
| نسخ احتياطي/تصدير | R2 للأرشيف + تصدير التقييمات كنسخ | `REPORT_ARCHIVES` |
| Time Series / أحداث | `raw_time_events` إلحاق فقط + `enterprise_audit_log` | الترحيل 0029 |

## ما لم يُنفَّذ ولماذا

- **لم يُشغَّل Firebase Emulator** لعدم وجود Firebase في المشروع.
- **لم تُكتب Firestore Security Rules** لعدم وجود Firestore؛ بدلها اختبارات API تتحقق من:
  رفض غير المصرح، منع تعديل الحدث الخام، منع تعارض الجداول، منع تعديل/حذف التقييمات.
- **لم تُضف حزمة Firebase** لأن ذلك سيدخل اعتمادية غير مستخدمة ويكسر المعمارية القائمة.

إن رغب المالك مستقبلاً في ترحيل إلى Firebase فعلي، فالعقد `hadir.attendance.v1` والمحرك النقي
(`backend/src/enterprise/{time,schedules,pairing,evaluation}.ts`) مصممان ليكون انتقال طبقة التخزين
وحده كافياً؛ لا حاجة لتغيير قواعد الاحتساب.
