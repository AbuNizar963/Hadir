# خطة إعادة هندسة CI/CD لمشروع Hadir

## نطاق التنفيذ الآمن

هذا الفرع يضيف ضوابط قابلة للمراجعة فقط. لا ينفّذ نشر Production، ولا ترحيلات Production D1، ولا يغيّر إعدادات Cloudflare أو GitHub الخارجية. لا يحتوي المستودع على أسرار أو صادرات قواعد بيانات. أي أمر D1 بعيد في المسارات الجديدة مشروط بالبيئة المحمية، والتحقق من الاسم والمعرّف، ونجاح النسخة الاحتياطية والاستعادة المحلية.

## معلمات التخصيص

الحالة تعني: **مؤكدة من الإعداد الحالي** أو **تحتاج تأكيد مالك النظام** أو **اعتماد خارجي خارج المستودع**.

| المعلمة | القيمة الحالية غير السرية | الحالة | الإجراء قبل التفعيل |
|---|---|---|---|
| Worker Production | `hadir-api` | مؤكدة من الإعداد الحالي | مطابقة الاسم في Cloudflare قبل أول إصدار |
| Worker Stage | `hadir-api-rollout-stage` | مؤكدة من الإعداد الحالي | لا يُسمح باستبداله بموارد Production |
| Pages Production | `hadir-9rq` / `https://hadir-9rq.pages.dev` | تحتاج تأكيد مالك النظام | تأكيد اسم مشروع Pages الرسمي ونطاقه |
| Pages Stage | `hadir-stage` / `https://hadir-stage.pages.dev` | تحتاج تأكيد مالك النظام | تأكيد أن المشروع منفصل وأن الربط التلقائي مضبوط |
| D1 Production | `hadir` / `c9a96776-fcaa-4ae0-befa-b8c5a9345ebe` | مؤكدة من الإعداد الحالي | إعادة التحقق قراءة فقط في بيئة الإصدار |
| D1 Stage | `hadir-rollout-stage-20261203` / `6a7af98f-96de-4300-8401-3876626c8fcf` | مؤكدة من الإعداد الحالي | إعادة التحقق قراءة فقط قبل ترحيل Stage |
| رابط تطبيق/API Production | `https://hadir-9rq.pages.dev` / `https://hadir-api.abunizar963.workers.dev` | مؤكدة من الإعداد الحالي | اختبار build-version وhealth بعد النشر |
| رابط تطبيق/API Stage | `https://hadir-stage.pages.dev` / `https://hadir-api-rollout-stage.abunizar963.workers.dev` | مؤكدة من الإعداد الحالي | اختبار read-only smoke فقط |
| GitHub Environments | `staging`, `Production`, `production-d1-migrations` | مؤكدة من الإعداد الحالي | إضافة مراجعين لبيئة `Production` قبل التفعيل |
| أسرار النسخ الاحتياطي | `CLOUDFLARE_D1_BACKUP_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | تحتاج تأكيد مالك النظام | Token بقراءة D1 وكتابة/قراءة كائنات R2 فقط |
| أسرار D1 Stage | `CLOUDFLARE_STAGE_D1_MIGRATION_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | مؤكدة من أسماء الإعداد الحالي | منع أي fallback إلى سر Production |
| أسرار Worker Stage | `CLOUDFLARE_STAGE_WORKER_DEPLOY_TOKEN`, `HADIR_STAGE_JWT_SECRET` | مؤكدة من أسماء الإعداد الحالي | التحقق من الصلاحيات والوجود دون قراءة القيم |
| أسرار Worker Production | `CLOUDFLARE_WORKER_DEPLOY_TOKEN`, `JWT_SECRET`, مفاتيح VAPID | مؤكدة من أسماء الإعداد الحالي | أقل صلاحية، وتُتاح فقط بعد بوابة Production |
| أسرار Pages | `CLOUDFLARE_STAGE_PAGES_DEPLOY_TOKEN`, `CLOUDFLARE_PAGES_DEPLOY_TOKEN` | تحتاج تأكيد مالك النظام | Pages Edit للمشروع المعني فقط، بلا D1 Edit |
| Capabilities وschema | health، compatibility، `diagnostic_incidents` وفهارسه | تحتاج تأكيد مالك النظام | تثبيت القائمة في postflight ومراجعتها مع مالك API |
| جدولة النسخ | يومياً UTC، backup فقط | تحتاج تأكيد مالك النظام | اعتماد الوقت وRPO والاحتفاظ قبل تفعيل الجدولة |
| الاحتفاظ بالـ artifacts | 30 يوماً للنسخ المتحققة، 5 أيام لفحوص الأمن | مؤكدة من الإعداد الحالي | تغييرها فقط بقرار تشغيلي موثق |
| مفاتيح concurrency | `hadir-stage-release`، `hadir-production-release`، `hadir-production-d1-backup` | مؤكدة من الخطة | `cancel-in-progress: false` للنسخ والترحيلات والنشر |

## اعتماد Cloudflare الخارجي

لا يمكن التحكم في Git integration الخاص بـCloudflare Pages من YAML. إذا كان مشروع Pages Production ينشر تلقائياً عند الدفع إلى `main`، فهذا مسار يتجاوز بوابة الإصدار الموحدة. لا نغيّر هذا الإعداد في هذه المهمة. قبل تفعيل Production gate يجب على مالك Cloudflare إيقاف النشر التلقائي أو تحويله إلى نشر متحكم به، ثم توثيق النتيجة في إعدادات المشروع.

إذا كانت بيئة GitHub `Production` بلا مراجعين، فهذا خطر إعداد خارجي. يجب إضافة المراجعين قبل استخدام البوابة، وإلا لا يُعتبر الإصدار محمياً بموافقة وحيدة.

## خريطة المسارات

```text
Pull Request
  → backend/frontend/security CI + safe-PR guard + local SQLite migration tests
  → مراجعة ودمج إلى main

main commit SHA
  → reusable CI لنفس SHA
  → Stage D1 backup + checksum + SQLite restore + integrity_check + foreign_key_check
  → Stage migrations عند الحاجة + complete ledger + schema postflight
  → Stage Worker deploy + binding-name check
  → Stage Pages build/deploy
  → read-only health/compatibility/unauthorized smoke
  → Stage success marker لنفس SHA

Production release يدوي مع SHA/ref صريح
  → التحقق أن SHA على main وأن Stage نجح لنفس SHA
  → بوابة GitHub Environment Production (موافقة بشرية واحدة)
  → Production D1 backup/download/cmp/SQLite restore checks
  → Production migration عند الحاجة داخل نفس المسار فقط
  → Worker deploy ثم API/D1 compatibility
  → Pages deploy ثم build-version/PWA/CORS checks
  → ملخص الإصدار

Production backup مجدول
  → D1 export فقط → رفع R2 خاص → تنزيل ومطابقة checksum
  → SQLite restore + integrity_check + foreign_key_check + manifest
  → حذف الملفات المؤقتة؛ بلا نشر أو ترحيل
```

## قواعد منع التكرار والتعارض

- لا يوجد مسار محلي افتراضي يرحّل Production؛ `npm run migrate` محجوز للقاعدة المحلية.
- مسار Production الوحيد المقصود هو release اليدوي المرتبط بـ`main` وبعلامة Stage لنفس SHA.
- الترحيلات والنسخ لا تستخدم `cancel-in-progress: true`.
- لا تستخدم أسرار Production لمسار Stage، ولا تُطبع قيم الأسرار أو بيانات الموظفين.
- لا يُسمح بالنشر بعد ledger ناقص أو postflight ناقص.

## سجل التنفيذ والتحقق

سيُرفق مع Pull Request ناتج الاختبارات المحلية، ونتيجة حارس PR مقابل `origin/main`، وروابط فحوص GitHub الناتجة. لا تُعتبر أي عملية remote أو Production منفذة ضمن هذا الفرع.
