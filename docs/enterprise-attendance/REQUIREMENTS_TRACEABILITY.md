# مصفوفة تتبع المتطلبات — Hadir

**تاريخ التدقيق:** 2026-12-05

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
| HR-003 | المهمة 2 | أقسام وفروع ومسميات وتسلسل إداري | migrations `0031`, `0032`, `0035`؛ GET/POST/PATCH `/api/organizational-reference` بصلاحيات owner/manager ونطاق المؤسسة؛ Web/Flutter يدعمان إنشاء وتسمية وأرشفة المؤسسات والفروع والأقسام، مع منع الأرشفة عند وجود موظفين أو عناصر تابعة نشطة | API tests لإنشاء/تعديل/أرشفة النطاق + scope checks؛ إدارة حقول الهيكل الإضافية والتغطية الشاملة ما زالت مطلوبة | منفذ جزئياً |
| HR-004 | المهمتان 1 و2 | سجل تغييرات الموظف والتعيينات المؤرخة | `employee_lifecycle_events`, migration `0037`, effective status in both employee directories; timeline events update status snapshot atomically | repository/API/gateway tests + Web/Flutter parity | منفذ جزئياً |
| HR-005 | المهمة 2 | المستندات والمرفقات وصلاحياتها | R2 مرفقات HR مقيدة بالطلب والموظف؛ التحقق من توقيع PDF/JPEG/PNG/WEBP وبنية DOCX؛ تدقيق الرفع والتنزيل والحذف؛ معاينة PDF في Web وFlutter ومعاينة الصور؛ ملفات Office ما زالت تنزيل فقط، ومدة الاحتفاظ اختيارية بالإعداد | attachment access/signature/audit/retention tests + Flutter PDF preview CI؛ التحقق التشغيلي من سياسة retention بعد إعدادها ما زال مطلوباً | منفذ جزئياً |

## 3. الإجازات والأرصدة

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| LV-001 | المهمة 2 و3 | أنواع إجازات قابلة للإعداد | `backend/src/hr-leaves.ts`, `hr_leave_types`, `0030_hr_leave_foundation.sql` | API/schema test في `backend/test/enterprise/api.test.ts` | مكتمل ومثبت |
| LV-002 | المهمة 2 و3 | قواعد الاستحقاق والحدود والترحيل والتسوية | مسارا `accrue` و`rollover` خادميان مع سقف الترحيل، expiry/accrual ledger وidempotency؛ `leave-balance-scheduler.ts` مربوط بنافذة Cloudflare الشهرية ويستخدم timezone ومفاتيح ثابتة | اختبار الجدولة وإعادة التشغيل والنطاق `69/69`؛ تفعيل cron البعيد والنشر غير منفذين دون موافقة | منفذ جزئياً |
| LV-003 | المهمة 2 و3 | رصيد append-only وحركات مع السبب | `hr_leave_ledger` مع UNIQUE idempotency وtriggers append-only؛ اختبار update/delete المباشر موجود، وأضيفت حماية append-only لأحداث الإجازة وفترات الإذن في migration `0045_hr_request_event_immutability.sql` | API transaction tests + migration recovery checks؛ اختبار D1 production restore ما زال مطلوباً | منفذ جزئياً |
| LV-004 | المهمة 2 و3 و5 | طلب إجازة بدورة حياة كاملة | إنشاء/قراءة/موافقة/رفض/إلغاء/تمديد/عودة مبكرة وإكمال طبيعي وتعديل الطلب المعاد للموظف مع events وledger؛ واجهات Web/Flutter تميز completed/early-return/returned-for-edit | `api.test.ts` lifecycle and idempotency tests؛ محرك الموافقات العام والتشغيل بعد النشر ما زالا مطلوبين | منفذ جزئياً |
| LV-005 | المهمة 2 و3 | مستندات الإجازة وحمايتها | Web/Flutter upload/download/delete؛ فحص توقيع ومحتوى الملفات قبل تخزينها؛ تدقيق upload/download/delete في `enterprise_audit_log`؛ معاينة الصور وPDF على Web وFlutter؛ R2 expiry cleanup في cron مع retry آمن وmigration `0038`؛ مدة الاحتفاظ اختيارية عبر `HR_LEAVE_ATTACHMENT_RETENTION_DAYS` | attachment access/signature/audit/retention tests + Flutter PDF preview؛ معاينة صيغ Office ما زالت غير متاحة، وتفعيل retention الفعلي يتطلب تحديد المدة ونشر الإعداد | منفذ جزئياً |
| LV-006 | المهمة 2 و3 و5 | الإلغاء والتعديل والتمديد والتقسيم | تعديل الطلب المعلّق؛ أزرار إدارة الإلغاء/التمديد/العودة المبكرة/التقسيم أضيفت في Web وFlutter، وأزيلت من واجهة الموظف لمنع تنفيذ صلاحيات محظورة | اختبارات دورة الحياة والتقسيم + CI | منفذ جزئياً |
| LV-007 | المهمة 2 و3 و5 | القطع والعودة المبكرة وإرجاع الرصيد مرة واحدة | `actual_return_at` و`effective_end_at` واستعادة ledger idempotent | اختبار دورة الحياة في `api.test.ts` على Web وFlutter | منفذ جزئياً |
| LV-008 | المهمة 2 و3 | منع التداخل والخصم المزدوج والطلبات المتزامنة | overlap check وidempotency للطلب وledger consumption key؛ اختبارات متزامنة لتشغيل scheduler وإكمال الإجازات تثبت عدم تكرار الحركات/الأحداث؛ تقرير الأذونات يدمج الفترات المعتمدة المتداخلة دون تكرار | local D1 adapter concurrency tests pass; load/race verification against real Cloudflare D1 remains outstanding | منفذ جزئياً |
| LV-009 | المهمة 2 | ربط الإجازة بالحضور دون اعتبارها غياباً | `attendance-engine.ts` يقرأ `requests` المعتمدة | API/attendance tests | منفذ جزئياً |

## 4. الأذونات والموافقات

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| PRM-001 | المهمة 2 و3 | إذن بوقت/ساعات/فترة وسبب ونوع | migration `0043_permission_time_intervals.sql`؛ جدول `request_time_intervals` منفصل عن جدول الطلبات القديم؛ API يقبل instant محدداً بإزاحة زمنية ويثبت المنطقة الزمنية للمؤسسة؛ واجهات Web وFlutter تعرض وقت البداية والنهاية | API tests للتحقق من التحويل الزمني، التواريخ المحلية، رفض الفترة الناقصة/المعكوسة والمنطقة الزمنية القديمة؛ pure interval tests | منفذ جزئياً |
| PRM-002 | المهمة 2 و3 | ربط الإذن بالحضور والتقارير ومنع التداخل | `attendance-engine.ts` يدمج الإذن الزمني مع إجازات HR بالساعات في اتحاد فترات واحد لتجنب الخصم المزدوج؛ يضبط بداية/نهاية المناوبة ويحتسب الدقائق المتوقعة والمنفذة؛ الإعفاء الكامل فقط عند تغطية المناوبة كلها؛ الطلبات القديمة date-range تحافظ على سلوكها؛ VIP auto attendance يحترم الحدود المعدلة؛ دقائق الإذن والإجازة الساعية وإجمالي الإعفاء أصبحت محفوظة في حقائق الحضور وتظهر في تقارير Web وFlutter وتصدير CSV/XLSX؛ ما زالت سياسات الأجر والخصم المالي والتداخل المتقدم والتحقق التشغيلي غير مكتملة | اختبارات حدود البداية والنهاية، الإذن الداخلي، الإجازة الساعية، تغطية المناوبة كاملة، تداخل الفترات والعبور لمنتصف الليل | منفذ جزئياً |
| APR-001 | المهمة 2 و3 | محرك موافقات متعدد المستويات/متوازٍ | `hr_leave_approvals` يدعم خطوات مرتبة قابلة للتهيئة، والتحقق من الدور والانتقال المرحلي والاعتماد النهائي | اختبار multi-level approval في `api.test.ts` | منفذ جزئياً |
| APR-002 | المهمة 2 و3 | تفويض وتصعيد وإرجاع للتعديل وسبب رفض وإلغاء التفويض | API وواجهات Web/Flutter تدعم التفويض والتصعيد والإرجاع وإلغاء التفويض من المفوِّض/المالك؛ الإلغاء يعيد الموافقة للمفوِّض الأصلي ويسجل السبب في `enterprise_audit_log`. Migration `0045` تحفظ سجل التفويضات وتسمح بدورات إلغاء/إعادة تفويض متكررة مع تفويض نشط واحد لكل مرحلة | اختبارات API للصلاحيات والسبب والاستعادة والتدقيق والتكرار؛ فحص الترقية/الاستعادة يتحقق من الفهرس والسجل | منفذ جزئياً |
| APR-003 | المهمة 2 و3 | منع تكرار القرار وتنفيذ الأثر مرتين | leave approval يتحقق من `pending` ويستخدم ledger idempotency؛ محرك الموافقات العام غير مكتمل | اختبار duplicate approval في `api.test.ts`؛ concurrency العام ما زال مطلوباً | منفذ جزئياً |
| APR-004 | المهمة 2 و3 | إشعارات دورة الطلب دون فقد العملية الأساسية | `notification_outbox` يربط كتابة in-app notification وتفريغ push لكل اشتراك في D1 batch واحدة؛ مجدول 5 دقائق، lease، retry/backoff، dead-letter وواجهات owner للمتابعة وإعادة التشغيل؛ التسليم at-least-once | اختبارات atomic enqueue، retry، غياب VAPID، 404/410، إعادة التشغيل بعد إعادة الاشتراك، وتنافس leases؛ migration chain 0047 | قيد المراجعة؛ لم يُنشر |

## 5. الإعدادات والسياسات

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| SET-001 | المهمة 2 و3 | مركز إعدادات مصنف قابل للتحقق | `settings` key/value و`/api/settings` | settings API tests | منفذ جزئياً |
| SET-002 | المهمة 2 و3 | نطاق مؤسسة/فرع/قسم/موظف وeffective dates | `0031`, `0032`, `0035`؛ GET/POST/PATCH للمراجع التنظيمية مع owner-only mutation وscope-aware read؛ واجهات Web/Flutter لإنشاء وتسمية وأرشفة الهيكل، إضافة إلى سياسات حضور مؤرخة؛ ما زال مطلوباً استكمال الحقول الإدارية والربط الشامل بكل APIs | organizational reference API tests + cross-scope reads and safe archive dependency checks | منفذ جزئياً |
| SET-003 | المهمة 2 و3 | سجل تغييرات وrollback وصلاحيات وتأثير | `0041_settings_audit_log.sql` وسجل settings append-only؛ سياسات الحضور versioned effective-dated مع سبب وتدقيق، وإغلاق النسخة السابقة عند إصدار نسخة لاحقة؛ أضيف زر تحميل نسخة سابقة كقالب لإنشاء نسخة استعادة جديدة دون محو التاريخ؛ rollback العام لإعدادات النظام ما زال غير مكتمل | settings audit + effective policy versioning/restore-template tests; general rollback tests remain outstanding | منفذ جزئياً |
| SET-004 | المهمة 1 و2 | timezone مركزي تاريخي وDST | `system-timezone`, `timezone_history`, enterprise time | DST and boundary tests | مكتمل ومثبت |
| SET-005 | المهمة 2 | إعدادات الإجازات والأذونات والموافقات تؤثر فعلياً | أضيف resolver خادمي للسياسة الأكثر تخصيصاً (قسم/فرع/مؤسسة) حسب تاريخ المناوبة المحلي؛ recompute/preview يطبقان policy version من D1، مع API وواجهات إدارة مؤرخة في Web/Flutter؛ payroll rates and full approval policy linkage remain outstanding | effective policy date/scope/API/engine tests pass in backend CI; production D1 rollout not performed | منفذ جزئياً |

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
| ATT-009 | المهمة 1 و2 | منع فقد تسجيل الحضور عند انقطاع الاتصال بعد الإرسال | Web: `attendancePendingStore.ts` يحفظ مرجع challenge فقط ويعيد المحاولة عند عودة الاتصال؛ Flutter: تخزين المحاولة غير المؤكدة وإعادة إرسالها؛ Backend على الفرعين يعيد السجل الأصلي عند نجاح التسجيل، ويرفض التحدي المنتهي غير المسجل دون اعتماد تلقائي (PR #207/#208) | Web local-store + route verification؛ Backend challenge replay tests؛ Flutter App CI | منفذ جزئياً |

## 7. التقارير والتجربة

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| RPT-001 | المهمة 1 و2 | التقرير اليومي بلا تغيير بصري | baseline images/PDF | pixel comparison | مكتمل ومثبت |
| RPT-002 | المهمة 2 | تقارير الإجازات والأذونات والأرصدة والقطع والتمديد | `/api/hr/reports/leave` يعرض الطلبات وحالات الإكمال/العودة، الأرصدة، ledger movements، وقرارات الأذونات ودقائق اتحاد فتراتها؛ يدعم نطاق المدير وفلاتر الموظف ونوع الإجازة مع رفض الموظف/نوع الإجازة خارج النطاق | اختبارات API للبيانات متعددة المجموعات وفلاتر التاريخ/الموظف/النوع والعزل بين المؤسسات؛ production Worker وD1 schema rollout ما زالا غير منفذين | منفذ جزئياً |
| RPT-003 | المهمة 2 | PDF/Excel والطباعة والتحقق من الصلاحيات | تقارير HR تدعم CSV/Excel/PDF في Web وExcel/PDF في Flutter؛ تعرض حالات completed/early-return/returned-for-edit في الملخص والصفوف والتصدير؛ التقرير اليومي الأصلي لم يتغير | export code covered by CI; production PDF worker compatibility and visual print verification remain outstanding | منفذ جزئياً |
| UX-001 | المهمة 2 | دورة الموظف كاملة على Web وFlutter | إنشاء الطلب وعرض الأرصدة موجودان؛ عمليات ما بعد الاعتماد أصبحت في واجهات الإدارة، لكن سجل الحركات والمرفقات والتقارير وواجهات الأذونات ما زالت ناقصة | end-to-end cross-platform test | منفذ جزئياً |

## 8. الأمان والبيانات والبنية التحتية

| المعرّف | المصدر | المتطلب | المكان/الدليل | طريقة الاختبار | الحالة |
|---|---|---|---|---|---|
| SEC-001 | المهمة 1 و2 | server-side role checks وعزل بيانات الموظفين | Worker authorization وenterprise API | API authorization tests | منفذ جزئياً |
| SEC-002 | المهمة 2 | عزل المؤسسة/الفروع/الأقسام | أساس كيانات النطاق موجود في migrations `0031/0032/0035` وبعض فلاتر الإجازات؛ تقرير HR يفلتر الطلبات والأرصدة والحركات وفترات الأذونات بنطاق المدير | اختبار API يزرع بيانات مؤسسة ثانية ويثبت استبعادها من مجموعات التقرير الأربع ورفض `employeeId` خارج النطاق؛ التغطية الشاملة لبقية APIs وعمليات CRUD ما زالت غير مثبتة | منفذ جزئياً |
| SEC-003 | المهمة 2 | audit كامل لكل عملية حساسة | سجلات التدقيق append-only؛ عمليات رفع/تنزيل/حذف مرفقات الإجازة تسجل في `enterprise_audit_log`؛ migration `0044` تحمي السجلات وأحداث الإجازة وفترات الإذن من التعديل/الحذف | attachment audit tests pass; unified audit coverage for remaining mutations/delegations remains outstanding | منفذ جزئياً |
| SEC-004 | المهمة 2 | مرفقات آمنة بروابط وصلاحيات وretention | مسارات R2 مقيدة بالطلب والموظف؛ توقيع الملف يتحقق قبل التخزين؛ فشل تسجيل تدقيق التنزيل يمنع تسليم الملف؛ cleanup آلي bounded/retry-safe عند ضبط retention | access/signature/audit/retention tests pass; actual R2 retention configuration and post-deploy verification remain pending | منفذ جزئياً |
| INF-001 | المهمة 2 | فحص Cloudflare resources وQueues/KV/R2/D1 وخطة backup/restore | حاوية R2 الأوروبية `hadir-d1-backups` تحتوي 5 نسخ SQL و5 manifests؛ أحدث SQL بحجم 15,830,706 بايت وSHA-256 `1a6d629be4a50d3be4d62513d3357fb040d7ab0962160a95b5e9f7fca9e3d641`، ونجح تنزيله ومقارنته byte-for-byte واستعادته إلى SQLite محلي. اختبار D1 Time Travel على قاعدة مؤقتة وبيانات اصطناعية نجح. الاستعادة من SQL إلى D1 بعيدة معزولة لم تثبت بعد؛ PR #209 يضيف workflow نسخ احتياطي يدوي فقط ولم يُشغّل على الإنتاج | Run #47379211016 + isolated D1 Time Travel drill + PR #209 CI | منفذ جزئياً |
| INF-002 | المهمتان 1 و2 | migrations قابلة للترقية والتراجع ومسار موحد | migrations `0036–0045` المتناظرة في `migrations/` و`migrations-stage/`؛ `0045` تعيد بناء جدول التفويضات مع حفظ السجلات وتقييد الفهرس على النشط فقط؛ اختبار upgrade/restore المحلي وفحص parity يمران؛ rollback الفعلي ما زال مطلوباً | migration parity + isolated upgrade/recovery check OK; no Stage/Production migrations applied | منفذ جزئياً |
| INF-003 | المهمة 2 | نشر آمن وفحص post-deploy وخطة rollback | لم يتم النشر بناءً على شرط الموافقة | deployment checklist | متعذر مؤقتاً |

## 9. الاختبارات الرسمية الحالية

| المعرّف | الدليل | النتيجة |
|---|---|---|
| TST-001 | Web Frontend CI [47196527520](https://github.com/AbuNizar963/Hadir/actions/runs/47196527520) | نجاح على Web SHA البرمجية `f7a6e5e36fd0d934e2381c2e74a66dae66455db7`: فحوص المسارات وtypecheck وlint وproduction build نجحت |
| TST-002 | Web Backend [47196527446](https://github.com/AbuNizar963/Hadir/actions/runs/47196527446)، Flutter Backend [47196533185](https://github.com/AbuNizar963/Hadir/actions/runs/47196533185) | CI ناجح على Web SHA `f7a6e5e3…` وFlutter SHA `a734115f…`؛ محلياً 202/202 اختباراً لكل فرع، وفحص الترقية/الاستعادة المعزول ناجح |
| TST-003 | Flutter App [47196533063](https://github.com/AbuNizar963/Hadir/actions/runs/47196533063) — المحاولة 2 | نجاح على Flutter SHA البرمجية `a734115f0b2c30cd4baed7152d3e3c5c3bc01bee`: `flutter analyze` و`flutter test` والتحقق من عقد المنصتين والاستعادة؛ Android debug/release APK وiOS unsigned build اكتملت ورفعت بنجاح |
| TST-004 | iOS unsigned build ضمن [Flutter App CI 47196533063](https://github.com/AbuNizar963/Hadir/actions/runs/47196533063) — المحاولة 2 | نجاح بناء CI غير موقع؛ أُلغيت المحاولة الأولى دون خطوات/سجل runner ثم نجحت الإعادة، ولا يثبت ذلك التشغيل على جهاز iOS فعلي |
| TST-005 | Flutter SDK محلياً في Sandbox | متعذر محلياً لعدم توفر SDK؛ تم الاعتماد على CI على SHA الجديدة، ولا يوجد تشغيل مثبت على أجهزة فعلية |
| TST-006 | Firebase Emulator/Security Rules | لا ينطبق؛ المشروع Cloudflare Workers + D1 + R2 وليس Firebase |
| TST-007 | Web Frontend/Backend/Workflow [47196527520](https://github.com/AbuNizar963/Hadir/actions/runs/47196527520)، [47196527446](https://github.com/AbuNizar963/Hadir/actions/runs/47196527446)، [47196527602](https://github.com/AbuNizar963/Hadir/actions/runs/47196527602)؛ Flutter Backend/Workflow/App [47196533185](https://github.com/AbuNizar963/Hadir/actions/runs/47196533185)، [47196533044](https://github.com/AbuNizar963/Hadir/actions/runs/47196533044)، [47196533063](https://github.com/AbuNizar963/Hadir/actions/runs/47196533063) | جميع فحوص الكود ناجحة على آخر SHAs البرمجية المذكورة؛ التوثيق اللاحق فقط لا يغيّر ملفات التطبيق، ولا تثبت النتائج التشغيل على أجهزة فعلية |

## الأولويات التنفيذية التالية

1. توحيد عقد الطلبات ومسار التنفيذ بين Web وFlutter.
2. إضافة migration آمن مشترك بعد تثبيت خط migrations، دون تطبيق إنتاجي.
3. تنفيذ vertical slice للإجازات: catalog، policy، ledger، request lifecycle، approval، attendance integration.
4. تنفيذ early return/extension/cancellation/idempotency والاختبارات المتزامنة؛ تم تنفيذ الانتقالات الأساسية واختبارها، وتبقى اختبارات التزامن والتعديل/التقسيم.
5. بناء مركز settings مؤرخ ونطاقي وربطه فعلياً بالمحركات.
6. إكمال اختبارات الأمن والمرفقات والتكامل والتقارير.
7. اكتمل تحقق CI لـ iOS وAndroid على الرؤوس الحالية؛ تبقى اختبارات الأجهزة الفعلية غير مثبتة، وتُراجع البنود الوظيفية المتبقية قبل أي قرار دمج.


## Production rollout snapshot — 2026-12-02

This section records the live D1 state observed during the controlled rollout review. It is not permission to replay already-applied migrations.

- Remote D1 database `hadir` has migration records for `0031_leave_scope_foundation.sql`, `0032_admin_scope_foundation.sql`, and `0035_organizational_reference_model.sql`. These three migrations are already applied and MUST NOT be replayed.
- Pending migration files at review time: `0027_normalize_stale_open_daily_status.sql`, `0028_attendance_challenges.sql`, `0029_enterprise_attendance_engine.sql`, `0030_hr_leave_foundation.sql`, `0033_hr_leave_attachments.sql`, and `0034_hr_approval_delegation_escalation.sql`.
- The `attendance_challenges` table and its two indexes already exist in D1 from the earlier schema history. Migration 0028 uses `IF NOT EXISTS`; verify its exact schema before recording it as applied.
- Migration 0027 would normalize 47 derived daily-attendance rows currently marked `OPEN`; all 47 have a non-null `check_in_at`. No data was changed during this review.
- The organizational backfill currently shows 143 employees and 4 admin accounts assigned to `org-default`; a read-only `PRAGMA foreign_key_check` returned no violations.
- Cloudflare R2 has an EU-jurisdiction `hadir-d1-backups` bucket (location EEUR) and a separate default-jurisdiction bucket with the same name (location WEUR). The EU bucket contains five SQL exports and five manifests; the latest manifest is tied to successful workflow run [47379211016](https://github.com/AbuNizar963/Hadir/actions/runs/47379211016) and reports `restore_test: passed`. The default-jurisdiction bucket contains only the 1,083-byte pre-migration bookmark manifest. `hadir-report-archives` and `hadir-leave-attachments` exist in both EU and default namespaces; `hadir-profile-images` is default only. The manual deployment workflow exports to the EU namespace, downloads and byte-compares the SQL, and restores it into local SQLite before proceeding.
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

A jurisdiction-aware read-only inventory confirmed EU buckets `hadir-d1-backups`, `hadir-report-archives`, and `hadir-leave-attachments`, plus default-jurisdiction counterparts for the backup, report-archive, and leave-attachment names and the default-only `hadir-profile-images` bucket. The EU backup namespace contains five SQL/manifest pairs; the default backup namespace contains only the older bookmark manifest. The report and attachment buckets remain unbound in the live Worker according to the reviewed configuration. This inventory check itself made no Worker or D1 changes.


### Cross-platform backend parity — 2026-12-03

- All 68 tracked migration files have identical paths and blob hashes across the two active feature branches.
- All 62 shared `backend/src` TypeScript/JavaScript files are identical by blob hash. Flutter retains three additional legacy modules that are not imported by the shared Worker entrypoint and were left in place rather than deleted without a separate cleanup review.
- The 12 backend test files are identical by blob hash.
- `backend/package-lock.json`, `backend/schema.sql`, `backend/package.json`, and `backend/wrangler.jsonc` are aligned across the feature branches.
- A formatting-only follow-up from the Flutter CI formatter was also mirrored to Web. The shared Worker gateway chain now starts from the same entrypoint and uses the same shared backend code on both branches.
- Separate EU R2 buckets are provisioned for backup, report archives, and leave attachments. The EU backup bucket contains five SQL/manifest pairs; the latest export has a successful local SQLite restore validation. The default-jurisdiction backup namespace is separate and contains only a bookmark manifest.


---

## تصحيح الحالة التنفيذية بعد دمج PR #154 و#155 — 2026-12-03

> هذا الملحق هو المرجع الأحدث للحالة الفعلية، ويصحح أي أرقام أو حالات PR أو نشر أو نسخ احتياطية أقدم في هذا الملف. لا تُعدّ الحالات أدناه دليلاً على نشر الإنتاج.

### 1. حالة الفروع وطلبات السحب

- تم دمج PR #154 في `main` بالـ merge commit `a87686936142c0b1db8dd10af2bab06f255a8b80`.
- تم دمج PR #155 في `flutter-mobile-app` بالـ merge commit `fba3e345dfe4370bf7fecaa30fc3484e88c6e999`.
- إصلاحات المتابعة محفوظة في PR #156 للويب وPR #157 لـFlutter، وكلاهما يستهدف فرعه الأساسي الصحيح، ولا توجد تعديلات مباشرة على `main` أو `flutter-mobile-app`.
- آخر SHA موثق وقت هذا الملحق: Web `5d783c30c17acef8d97b47335977d01da292b75d`، Flutter `7addfed56099d834237bd78a61638c1ee9079356`.

### 2. دورة الإجازات وربطها بالحضور

- أضيفت migration `0037_hr_leave_completion.sql` لإضافة `completed_at` وفهرس الإكمال دون إعادة بناء جدول الطلبات أو تغيير قيد الحالات التاريخي.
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
| الهيكل المؤسسي | منفذ جزئياً | اختبار عزل شامل لجميع مسارات الإدارة والتأثيرات التشغيلية بعد النشر |
| دورة الإجازات | تحسن جوهرياً واختباراته الخادمية ناجحة | نشر migration/Worker، واستكمال دورة المرفقات والتقارير والاختبار التشغيلي |
| تقارير HR | منفذ جزئياً | التحقق البصري بعد النشر وربط تقارير الرواتب/الاستحقاقات التشغيلية |
| الأمان والمرفقات والتزامن | منفذ جزئياً | تغطية audit الموحدة واختبارات تزامن حقيقية على D1، والتحقق التشغيلي من retention |
| النسخ الاحتياطي والاستعادة والترقيات | منفذ جزئياً | اختبار استعادة SQLite معزول يثبت integrity/foreign keys/triggers/index؛ ما زالت نسخة SQL دائمة في R2 واستعادة من نسخة إنتاجية إلى D1 معزول مطلوبة |



### 7. متابعة تنفيذ وثيقة المهمة — دورة الموظف والمناوبات الممتدة

- أضيفت واجهتا GET/POST /api/enterprise/employees/:id/lifecycle لسجل دورة حياة الموظف المؤرخ؛ الكتابة للمالك/المدير فقط، والقراءة محكومة بنطاق الموظف، وكل حدث يتطلب سبباً ويُسجل في enterprise_audit_log.
- أضيفت دالة حل حالة الموظف حسب تاريخ المناوبة من employee_lifecycle_events، مع إبقاء employees.status fallback للموظفين الذين لم يبدأ لهم سجل تاريخي. أحداث النقل لا تغير الأهلية؛ التعليق/الإجازة الوظيفية/الإنهاء توقفها، والمباشرة/الاستئناف/العودة/إعادة التعيين تعيدها وفق التاريخ.
- أصبحت قائمة موظفي محرك الحضور تعرض الحالة السارية اليوم من سجل دورة الحياة، مع تحميل جماعي للأحداث لتجنب استعلام منفصل لكل موظف.
- تم توحيد ذلك مع قائمة الموظفين القديمة أيضاً؛ عند وجود جدول دورة الحياة تُعرض الحالة الفعلية المؤرخة، وعند عدم وجود ترحيل الجدول يستمر المسار القديم دون تعطيل.
- رُبط السجل بالعمليات القائمة أيضاً: إنشاء الموظف يسجل HIRE ثم START في معاملة واحدة، تعديل حالته يسجل SUSPEND/RESUME/REHIRE/TERMINATE، تغيير المؤسسة/الفرع/القسم/الموقع يسجل TRANSFER، والأرشفة تسجل TERMINATE مع إبطال الجلسات دون حذف السجل. فُرض نطاق المدير على الموظف الحالي والوجهة الجديدة عند النقل.
- إضافة حدث دورة الحياة من واجهة API تحدّث سجل الحدث ولقطة employees.status في D1 batch واحد؛ بذلك تستمر بوابات الدخول والحضور القديمة في احترام التعليق والإنهاء دون الاعتماد على قراءة سجل الأحداث في كل طلب.
- أضيفت migration 0038_employee_lifecycle_immutable.sql لمنع تعديل أو حذف سجل دورة الحياة، وربطها بمحول D1 الاختباري. لم تُطبق على الإنتاج.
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

- أُعيد تصميم migration `0042_requests_review_audit.sql` لتنشئ جدول تدقيق منفصلاً append-only بدلاً من إضافة أعمدة إلى جدول `requests` القديم؛ بذلك لا يحدث تعارض مع قواعد البيانات التي سبق أن أنشأت أعمدة المراجعة في migration `0004`، ولا تعتمد دورة الطلب على اختلاف المخطط التاريخي.
- يسجل `transitionPendingRequest` انتقال pending إلى approved/rejected وسجل المراجع والوقت داخل D1 batch واحدة. محاكاة D1 في الاختبارات تصفّ المعاملات المتزامنة مثل D1، واختبار المراجعين يثبت فوز مراجع واحد فقط. فشل الإشعار لا يعيد قرار المراجعة إلى pending بعد تسجيله.
- أضيفت migration `0043_permission_time_intervals.sql` وجدول `request_time_intervals` منفصل عن جدول `requests`؛ تحفظ الفترة كـ UTC instants مع اسم المنطقة الزمنية، وتبقى الطلبات القديمة ذات start_date/end_date متوافقة دون إعادة تفسيرها.
- تقبل واجهة الطلبات الجديدة وقت البداية والنهاية مع offset، وتتحقق من المنطقة الزمنية الحالية للمؤسسة قبل الحفظ. يُشتق نطاق التاريخ المحلي من الفترة الفعلية، وتُحفظ بيانات الطلب والفترة في D1 batch واحدة.
- أضيفت دالة نقية `permission-intervals.ts` لدمج الفترات المتداخلة/المتجاورة واحتساب التغطية الفعلية للمناوبة. لا يتحول الإذن الجزئي إلى حالة PERMISSION لليوم كله؛ إذن بداية المناوبة يعدّل حد الحضور، وإذن نهايتها يعدّل حد الانصراف، والإذن الداخلي يخفض الدقائق المتوقعة ويخصم من الدقائق المنفذة فقط عندما تسجل الحضور إحاطة كاملة بفترة الإذن. تغطية كامل المناوبة فقط تمنح إعفاءً كاملاً.
- تم ربط المنطق بمحرك الحضور وبأوامر VIP التلقائية، وإضافة واجهات إدخال/عرض الأذونات الزمنية في Web وFlutter. يظل الطلب legacy date-range كما هو لمن لم يحدّث تطبيقه.
- فحص توافق Worker أصبح يتطلب migrations `0041` و`0042` والجداول والمشغلات الجديدة، كما حُدّثت بوابات نشر API وFrontend؛ هذا تغيير في ملفات النشر فقط، ولم يتم تشغيل نشر أو تطبيق migrations على D1 الإنتاجية.
- الحالة تبقى «منفذ جزئياً» حتى تكتمل فحوص CI على أحدث SHA في كلا الفرعين، وتُستكمل تغطية المناوبات متعددة الأيام والتقارير وسياسات الأجر والتشغيل بعد النشر المصرح به.

## Update — 2026-12-03: settings audit and recompute policy hardening

- أضيفت migration `0041_settings_audit_log.sql` في `backend/migrations` و`backend/migrations-stage` على فرعي Web وFlutter، مع تطابق byte-for-byte.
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

## Update — 2026-12-03: HR reports, effective policies, organizational references and audit immutability

- Added `GET /api/hr/reports/leave` on both branches. It enforces owner/manager employee scope, uses the organization timezone for local-day boundaries, returns leave requests with completion/early-return/returned-for-edit distinctions, balance snapshots, ledger movements, and permission intervals. Permission-minute totals include approved intervals only, merge overlaps per employee, and clip to the requested reporting period. Internal idempotency keys and creator IDs are not exposed in report rows.
- Added Web and Flutter HR reporting screens. Web supports CSV, formatted XLSX and server-generated PDF; Flutter supports XLSX sharing and Arabic PDF generation/printing. Both surfaces expose request, balance, movement and permission sections.
- Added `GET/POST /api/enterprise/policies` with owner-only policy creation, validated values, scope hierarchy, effective dates, version conflict checks and audit events. The attendance engine resolves the most specific active policy (department, branch, organization) for each local shift date; historical evaluation rows are not silently rewritten.
- Added `GET/POST /api/organizational-reference` through the current Worker router. Reads are scope-aware; owner-only mutation supports organizations, branches and departments. Web/Flutter policy management screens can create those references and versioned attendance policies. Rename/deactivation workflows remain outstanding.
- Added migration `0045_hr_request_event_immutability.sql` to make `hr_leave_request_events` and `request_time_intervals` append-only. The isolated recovery script applies it, checks production/stage file parity, tests blocked update/delete operations and verifies trigger survival after restore.
- Latest verified Backend Check heads before this documentation refresh: Web `b4b77a06ff9ad9ebff42aa381d1b03c867228b6a` and Flutter `bb0ca5ddb13c0075f7d27816898c421140f66fdc`; both reported 193/193 tests passing and `isolated partial-production migration and recovery check: OK`. Flutter Android/iOS builds were still running at the time of this note.
- These are branch-level source changes only. No Cloudflare Stage/Production migrations, Worker/Pages deployments, merges, or production data changes were performed. Stage D1 still requires a separately approved migration plan; production backup/restore proof and deployment approval remain prerequisites.

## Update — 2026-12-03: organizational lifecycle and version restore hardening

- Extended `0045_hr_request_event_immutability.sql` to protect `enterprise_audit_log` from UPDATE/DELETE in addition to `hr_leave_request_events` and `request_time_intervals`. The isolated upgrade/recovery test now inserts audit evidence, asserts all append-only guards, and verifies trigger survival after restore. Production/stage migration file parity remains enforced.
- Added owner-only `PATCH /api/organizational-reference/:entity/:id` with audited rename and safe archive. Organization/branch/department archiving is rejected while employees or active dependent records remain attached. Web and Flutter management screens expose rename/archive controls.
- Added a policy-version restore-template action in Web and Flutter. It copies a historical policy into the form so the owner can save it as a new effective-dated version; existing history is retained rather than overwritten.
- Latest verified Backend Check heads: Web `751ec4be11adb9d671c464da21d8979d75de6db8` and Flutter `d38d02f4e8bbdc05d7c03b30973f1732587143dc`; both passed 193/193 tests, zero failures/skips, and isolated upgrade/recovery. Web Frontend CI passed on the Web head. Flutter analyze/tests and cross-platform contract passed; Android APK packaging was still running and iOS unsigned packaging queued when this note was written.
- This appendix is documentation-only; no D1 migration was applied, no Worker/Pages deployment was made, and neither PR was merged.


## تدقيق النواقص وإصلاحات التحقق — 2026-12-04

يرتبط هذا الملحق بصفوف المتطلبات أعلاه ويصحح حالة التنفيذ بعد إصلاحات هذه الجولة؛ لا يغيّر حدود منع النشر أو الترحيل الإنتاجي.

- **LV-002 — الاستحقاق والترحيل:** المجدول يحدّ كل حركة استحقاق وترحيل بـ `max_balance_minutes` على الرصيد الحالي، ويحافظ على حد الترحيل `carryover_limit_minutes` ومفاتيح idempotency. اختبارات SQLite محلية تغطي الرصيد القريب من الحد، الترحيل الجزئي عند ضيق السعة، وإعادة التشغيل، مع الحفاظ على عدم تكرار ledger. النتيجة: Backend `207/207` في كلا المستودعين.
- **LV-008 — التداخل:** تمديد الإجازة يفحص الفترات المتداخلة قبل التنفيذ ويعيد فحصها داخل INSERT الخاص بـ ledger ضمن batch؛ اختبار lifecycle يثبت رفض التمديد المتداخل دون تغيير الطلب أو خصم الرصيد أو إنشاء حركة.
- **SEC-002 — العزل:** `/api/audit` يقيد المدير/المشرف بحسب المؤسسة والفرع والقسم المحفوظة في حساب الإدارة، ويفشل مغلقاً عند غياب نطاق المؤسسة؛ اختبار Worker يثبت عدم إرجاع السجلات خارج النطاق وبقاء وصول المالك شاملاً.
- **SEC-003 — تدقيق دورة الموظف:** حدث lifecycle وتحديث لقطة الموظف وسجل `enterprise_audit_log` تُرسل ضمن D1 batch واحدة؛ اختبار يسبب عمداً فشل إدخال التدقيق ويثبت التراجع عن الحدث وتغيير الحالة.
- **INF-001/INF-002 — الاستعادة المعزولة:** اختبار SQLite الاصطناعي يلتقط نسخة محلية، يعيد فتحها، يعيد فقط migrations الإضافية المعروفة بأنها idempotent (ويستثني ALTER/rebuild)، ثم يتحقق من البيانات والمشغلات و`foreign_key_check` و`integrity_check`. فحص migration parity `0036–0045` مستمر. هذا لا يثبت استعادة D1 حقيقية، ولا يقرأ/يغير Cloudflare أو بيانات الإنتاج.
- **ATT-009 — إعادة إرسال Web:** عند انقطاع الاتصال بعد إصدار challenge يعيد Web إرسال payload نفسه باستخدام `challengeId` ذاته مرة واحدة ضمن مدة صلاحية challenge، ما يتيح replay آمن إذا حُفظ الحدث على الخادم وفُقد الرد. لا تحفظ Web إحداثيات GPS أو QR في التخزين المحلي. الاستعادة الدائمة بعد إغلاق/إعادة تحميل الصفحة ما زالت غير مكتملة؛ إغلاقها بأمان يحتاج مسار تحقق خادمي أو مخزناً متصفحياً محمياً دون حفظ الموقع الحساس، لذلك تبقى الحالة جزئية.
- **الحفاظ على التقارير:** لم تُعدّل واجهة التقرير اليومي أو PDF/Excel أو الطباعة في هذه الجولة؛ فحوص route/typecheck/lint/build نجحت، لكن لا تمثل مقارنة بصرية جديدة.
- **النتائج المحلية الحالية:** `npm test` في `backend/` على فرعي Web وFlutter: `207/207` في كل منهما؛ سيناريو SQLite بعد الاستعادة نجح في كليهما. Web: `verify:routes`, `typecheck`, `lint`, و`build` نجحت. يوجد تحذير build قائم عن chunks أكبر من 500 KB، لا يمنع build ولا يعود لهذا التغيير.
- **حدود التحقق الحالي:** هذه نتائج محلية على الشيفرة قبل الالتزام؛ يلزم فحص Actions على SHA الجديدة بعد الدفع قبل إعلان نجاح CI. لا يُستنتج منها تشغيل Android/iOS على التغييرات الجديدة، أو صلاحية نشر Worker، أو تطبيق migrations، أو استعادة D1 فعلية. PR #156 و#157 يجب أن يبقيا مفتوحين دون دمج أو نشر.


## Final CI verification on pushed code heads — 2026-12-04

This entry supersedes earlier notes that the latest Actions runs were pending or that the Flutter mobile build had not yet been verified. It records the exact code commits tested; the documentation-only reconciliation commit that appends this entry does not alter application or workflow sources.

- **Web code head:** `63c94f76024ae36626ff87ab563215f84ec65ad7` on PR [#156](https://github.com/AbuNizar963/Hadir/pull/156), still open and Draft. [Backend Check 47208350914](https://github.com/AbuNizar963/Hadir/actions/runs/47208350914), [Frontend CI 47208350943](https://github.com/AbuNizar963/Hadir/actions/runs/47208350943), and [workflow validation 47208350691](https://github.com/AbuNizar963/Hadir/actions/runs/47208350691) all succeeded. Frontend route verification, typecheck, lint, and production build passed. Local Backend tests were `207/207`; isolated SQLite recovery passed.
- **Flutter code head:** `8932543ff2d8fea8a1b9b18f930e875a3017eeee` on PR [#157](https://github.com/AbuNizar963/Hadir/pull/157), still open and Draft. [Backend Check 47211403654](https://github.com/AbuNizar963/Hadir/actions/runs/47211403654), [Flutter Mobile 47211402933](https://github.com/AbuNizar963/Hadir/actions/runs/47211402933), and [workflow validation 47211403436](https://github.com/AbuNizar963/Hadir/actions/runs/47211403436) all succeeded. Flutter analyze/tests, cross-platform attendance contract, and isolated upgrade/recovery passed; Android debug/release APKs were built and uploaded as CI artifacts; unsigned iOS build/package also succeeded and was uploaded. Neither artifact represents store publication.
- The preceding Flutter Actions run `47208354076` failed when Maven Central returned HTTP 429 for the Kotlin BOM; its iOS job was cancelled before completion. `scripts/run-gradle-with-network-retry.sh` was corrected to retry HTTP 429 responses, with a local simulated 429-then-success test and a non-transient-failure test. The subsequent full Flutter workflow passed on the code head above.
- Backend test totals of `207/207` refer to local test runs on both repositories. CI Backend Check and migration-recovery jobs completed successfully on the exact Web/Flutter code heads; this remains a synthetic SQLite recovery test, not a real isolated Cloudflare D1 restore or rollback drill.
- Both PRs remain open and Draft. No PR was merged, no Worker/Pages deployment was run, no D1 migration was applied to production, and no production data or configuration was changed. The append-only documentation reconciliation is not a code change; CI evidence links above are scoped to the code heads explicitly listed.

## تدقيق Release Ready النهائي — 2026-12-04

- **رؤوس PR الحالية:** Web PR #156 عند `d6ec6ebcd90f79ab916745f98518d4bfec0037d2`، وFlutter PR #157 عند `8540a5b6449340dadbb9d8bd4ebf23b098180cac`. كلاهما مفتوح Draft وغير مدموج.
- **Web CI:** Backend Check وFrontend CI وWorkflow Validation نجحت على الرأس الحالي: [Backend](https://github.com/AbuNizar963/Hadir/actions/runs/47214053837/job/144638721401)، [Frontend](https://github.com/AbuNizar963/Hadir/actions/runs/47214053868/job/144638723527)، [Workflow validation](https://github.com/AbuNizar963/Hadir/actions/runs/47214053717/job/144638722666).
- **Flutter CI:** Backend Check وWorkflow Validation وFlutter analyze/test وAndroid debug/release APK وiOS unsigned build نجحت على الرأس الحالي؛ [Android/iOS](https://github.com/AbuNizar963/Hadir/actions/runs/47214059177/job/144638741195)، [Backend](https://github.com/AbuNizar963/Hadir/actions/runs/47214059216/job/144638740904)، [Workflow validation](https://github.com/AbuNizar963/Hadir/actions/runs/47214059256/job/144638741894)، [iOS unsigned](https://github.com/AbuNizar963/Hadir/actions/runs/47214059177/job/144638741902). خطوة حفظ التنسيق ظهرت `SKIPPED` وليست فشلًا.
- **الاختبارات المحلية المسجلة:** Backend `207/207`، والاختبارات الأساسية JavaScript `6/6`، واختبار `test-isolated-upgrade-recovery.mjs` ناجح. اختبار الاستعادة هنا SQLite/ملفات محلية اصطناعية، وليس Restore حقيقيًا إلى D1 أو اختبار rollback تشغيلي.
- **Cloudflare read-only:** Production D1 هو `hadir` (`c9a96776-fcaa-4ae0-befa-b8c5a9345ebe`) وStage D1 هو `hadir-rollout-stage-20261203` (`6a7af98f-96de-4300-8401-3876626c8fcf`). دفتر Production وStage يتوقف عند migration `0035` وقت الفحص، ولا توجد migrations `0036–0045` مطبقة على أي منهما. لم تُجرَ أي كتابة أو migration أو restore.
- **R2/النسخ الاحتياطي:** توجد نسخ SQL إنتاجية في مساحة R2 ذات jurisdiction=eu، بينما تحتوي المساحة الافتراضية التي تحمل الاسم نفسه على bookmark فقط. أحدث نسخة SQL موثقة في manifest الناجح المرتبط بتشغيل 47379211016؛ تم رفعها وتنزيلها ومقارنتها byte-for-byte واستعادتها إلى SQLite محلياً. تشغيل 2026-12-04 نفسه نشر Worker واجتاز فحوص ما بعد النشر؛ هذا نشر سابق لهذه الجلسة. لم يُثبت بعد استيراد نسخة SQL الإنتاجية إلى قاعدة D1 ثانية.
- **الحدود المتبقية:** لا Worker/Pages deployment، ولا merge، ولا تعديل Production، ولا Restore إلى Stage/Production. تبقى هذه إجراءات منفصلة تحتاج موافقة صريحة وخطة قناة رفع/استعادة آمنة. لذلك حالة Release Ready هي **جاهز من ناحية المصدر وCI، وغير مكتمل تشغيليًا** بسبب backup الدائم وD1 restore/migration/deployment المعتمدة.


## متابعة التنفيذ والتحقق — 2026-12-04 (PR #198 / PR #199)

هذا الملحق يصحح مراجع الرؤوس القديمة في الأقسام السابقة؛ الحالة الحالية هي PR #198 للويب وPR #199 لـ Flutter. لا يعني نجاح CI أن التغييرات دُمجت أو نُشرت.

### إصلاحات هذه الجولة
- احتساب دقائق العطلة على كل جزء من المناوبة يقع داخل يوم عطلة، بما في ذلك المناوبة التي تبدأ في اليوم السابق؛ اختبار 22:00–06:00 يثبت 360 دقيقة عطلة في اليوم التالي.
- جدولة استحقاق الإجازات تقرأ المنطقة الزمنية المركزية المخزنة في D1 أولاً، وتستخدم APP_TIMEZONE كقيمة احتياطية فقط؛ أضيف اختبار حدّ الشهر.
- استعلام أحداث المحرك المؤسسي يوسّع نافذة UTC ثم يرشّح كل حدث حسب منطقة IANA المخزنة معه، بدلاً من تفسير السجلات التاريخية بمنطقة النظام الحالية؛ اختبار تغيير Asia/Damascus إلى America/Los_Angeles يمر.
- أضيفت مهمة مصالحة دورية محدودة لإعادة بناء raw_time_events المفقودة من سجلات attendance القديمة خلال آخر 30 يوماً. تستخدم مفاتيح idempotency نفسها، ولا تعدل سجل الحضور الأصلي. يميز provenance السجلات التي أعيد بناؤها ويصرح بأن وقت الاستلام الأصلي لم يكن محفوظاً في جدول الحضور القديم.
- لا توجد migrations جديدة في هذه الجولة؛ تسلسل D1 من 0036 إلى 0046 اختُبر كما هو.

### الرؤوس الحالية ودليل CI
- Web PR #198: الفرع fix/cross-midnight-holiday-pay-web، SHA 8a878580cd8bcc148d119fbfaf8157cde036f630. Backend Check [47422579359](https://github.com/AbuNizar963/Hadir/actions/runs/47422579359) نجح بـ 237/237، وFrontend CI [47422579355](https://github.com/AbuNizar963/Hadir/actions/runs/47422579355) نجح. CodeQL [47422579909](https://github.com/AbuNizar963/Hadir/actions/runs/47422579909)، Trivy، OSV، Secret Scanning، Dependency Review وWorkflow Security Audit نجحت.
- Flutter PR #199: الفرع fix/cross-midnight-holiday-pay-flutter، SHA 1fb62ebf234fcd5d50c41ef722b1744c9c8b4166. Backend Check [47422581446](https://github.com/AbuNizar963/Hadir/actions/runs/47422581446) نجح بـ 214/214، وWorkflow Validation [47422581576](https://github.com/AbuNizar963/Hadir/actions/runs/47422581576) نجح. بناء Android وiOS في Flutter App [47422581497](https://github.com/AbuNizar963/Hadir/actions/runs/47422581497) كان قيد التنفيذ عند كتابة هذا الملحق؛ لا تُسجل نتيجة نجاح قبل اكتماله.
- اختبار سلسلة migrations المعزولة على الفرعين: 0036–0046، integrity_check=ok وforeign_key_check نظيف، وفحص partial-production upgrade/recovery نجح. هذا اختبار SQLite محلي وليس استعادة D1 فعلية.
- لم تُنشأ migration أو مورد Cloudflare جديد، ولم تتغير الفروع الأساسية أو بيانات/إعدادات الإنتاج، ولم يحدث merge أو deployment.

### الفجوات التي لم تُغلق بعد
- APR-001/APR-003: محرك الموافقات العام المتوازي/المشروط وقواعد التزامن العامة ما زالا غير مكتملين؛ الموجود هو موافقات الإجازات متعددة الخطوات.
- APR-004: أُضيف D1-backed outbox على فرعي Web وFlutter في PR #200 و#201، مع retry/backoff وdead-letter وowner replay. ما زال الدمج/تطبيق migration 0047 والنشر والتحقق الحي من VAPID والتسليم معلّقاً؛ لا يوجد Cloudflare Queue، والتسليم at-least-once وليس exactly-once.
- PRM-002/SET-005: قواعد الأجر والخصومات ومعدلات العمل الإضافي لم تُحسم؛ لا يجوز اختراع قيم قانونية أو تعاقدية.
- INF-001/INF-002: لا توجد نسخة SQL دائمة موثقة في R2، ولا استعادة فعلية إلى D1 معزولة أو rollback drill.
- LV-005/SEC-004: مدة الاحتفاظ بالمرفقات غير محددة كسياسة؛ الكود يدعم متغير إعداد اختياري، لكن لا يجوز تفعيله بمدة مفترضة.
- REP-003/RPT-001: لم تُجرَ مقارنة بصرية جديدة على هذا الرأس؛ baseline الهاتف والتعارض بين وصف baseline المكتبي/PDF في الأقسام السابقة يحتاجان إلى تسوية واختبار مرئي قابل للتكرار.
- ATT-009: حفظ المحاولات غير المؤكدة على Flutter موجود، لكن استعادة Web الدائمة بعد إغلاق الصفحة وتغطية تعارضات offline/online ما زالت جزئية.

الحالة العامة: إصلاحات المحرك والوقت ومصالحة سجل الأحداث دُمجت في main وflutter-mobile-app. APR-004 لديه تنفيذ D1 outbox قيد المراجعة على PR #200 و#201؛ بقية الفجوات والسياسات والاختبارات التشغيلية ما زالت مفتوحة.

### استكمال اختبار التصحيحات التاريخية — 2026-12-04
- وسّع استعلام repository أيضاً نطاق البحث ليشمل الحدث الأصلي إذا احتوى سجل AMEND على وقت بديل يقع داخل النطاق المطلوب؛ وبذلك لا يختفي حدث نُقل بتصحيح من يوم قديم إلى اليوم المطلوب.
- اختبار API يثبت نقل حدث من 2026-02-20 إلى 2026-03-02 ثم ظهوره في قائمة يوم 2026-03-02؛ نجح على الفرعين.
- Backend Check الأحدث على رؤوس الكود: Web 0ec1609aacf82b5d4cca38ed7dba9e58567dc07c نجح 238/238، وFlutter 5821f1e92873deb2cdf610e2d36c95cc00c893ea نجح 215/215، مع نجاح migration-chain/recovery المعزول.
- Web Frontend CI على SHA 0ec1609a… ناجح. CodeQL كان قيد التنفيذ عند هذا التحديث. Flutter App CI على SHA 5821f1e… قيد التنفيذ؛ لا تُعدّ حزم Android/iOS ناجحة قبل اكتمال خطوات البناء ورفع artifacts.
- أي commit توثيقي لاحق لهذا الملحق لا يغير كود التطبيق الذي اختبرته هذه التشغيلات.


## Verification refresh — 2026-12-05 (PR #198)

- **Web head:** `60d5528a7a0074a1d8027bb238d30d4d38230c92` on PR #198. In addition to the previously documented attendance, event-timezone, organization accrual, and mirror-reconciliation changes, the scheduled holiday-calendar refresh now derives its year using the centrally configured system timezone rather than APP_TIMEZONE alone.
- **Web backend CI:** [47426907558](https://github.com/AbuNizar963/Hadir/actions/runs/47426907558) passed, including the 240-test backend suite and isolated migration/recovery checks.
- **Web frontend CI:** [47426907440](https://github.com/AbuNizar963/Hadir/actions/runs/47426907440) passed route verification, typecheck, lint, and production build.
- **Security CI:** CodeQL [47426907372](https://github.com/AbuNizar963/Hadir/actions/runs/47426907372), Workflow Security Audit [47426907340](https://github.com/AbuNizar963/Hadir/actions/runs/47426907340), Trivy [47426907377](https://github.com/AbuNizar963/Hadir/actions/runs/47426907377), OSV [47426908310](https://github.com/AbuNizar963/Hadir/actions/runs/47426908310), Secret Scanning [47426907369](https://github.com/AbuNizar963/Hadir/actions/runs/47426907369), and Dependency Review [47426907460](https://github.com/AbuNizar963/Hadir/actions/runs/47426907460) passed.
- **Production read-only check:** 5 legacy attendance rows, 0 missing raw-event mirrors, 10 mirrored legacy events; one organization is configured for Asia/Damascus with 143 active employees. These were SELECT-only checks; no D1 writes or migrations were performed.
- PR #198 was merged into `main` (merge commit `c0c4be1448b1218078d83be35781b73a59414ce3`) and PR #199 into `flutter-mobile-app` (merge commit `6cde7c2ed45478edb86225fe4e9f078ce8433b3b`). No production D1 migration, Worker/Pages deployment, or production configuration change was made.
- Remaining gaps include general parallel/conditional approvals, policy-defined payroll calculations, durable backup and real D1 restore drill, approved attachment-retention period, durable Web offline replay/conflict handling, and fresh visual/PDF/print regression baselines. APR-004 is implemented in review branches but is not yet merged or deployed.


## Durable notification outbox implementation — 2026-12-05

- PR #198 merged into `main` at `c0c4be1448b1218078d83be35781b73a59414ce3`; PR #199 merged into `flutter-mobile-app` at `6cde7c2ed45478edb86225fe4e9f078ce8433b3b`.
- New Web PR #200 uses `feature/durable-notification-outbox-web` (head `0bf344e83f52e4d3216de5935e156eca25a7f83a`) and is ready for review. Backend Check [47431856722](https://github.com/AbuNizar963/Hadir/actions/runs/47431856722) passed 245/245 tests; Frontend CI [47431856729](https://github.com/AbuNizar963/Hadir/actions/runs/47431856729), CodeQL [47431856826](https://github.com/AbuNizar963/Hadir/actions/runs/47431856826), and security/dependency checks passed.
- New Flutter PR #201 uses `feature/durable-notification-outbox-flutter` (head `f63940b0f8b55cffb409d29923c13f5f0d0a790d`) and remains Draft while mobile artifacts build. Backend Check [47431610755](https://github.com/AbuNizar963/Hadir/actions/runs/47431610755) passed 222/222 tests; workflow validation [47431610734](https://github.com/AbuNizar963/Hadir/actions/runs/47431610734) passed. Android build is in progress and iOS unsigned build is queued in [47431610694](https://github.com/AbuNizar963/Hadir/actions/runs/47431610694).
- Migration `0047_durable_notification_outbox.sql` is byte-identical between production and stage migration directories on both branches. Isolated SQLite migration chain 0036–0047 passed with `integrity_check=ok` and clean `foreign_key_check`.
- Notifications and push delivery rows are persisted in one D1 batch. The existing five-minute cron claims bounded leased work, retries transient failures, and dead-letters permanent failures. Owner-only summary, dead-letter listing and replay endpoints are present. Missing VAPID configuration defers rather than discards deliveries.
- Delivery is at-least-once; exactly-once cannot be guaranteed across D1 and the external push provider. Dead-letter/delivered retention remains policy-dependent. No Cloudflare Queue was provisioned.
- Neither PR #200 nor #201 has been merged. Migration 0047 has not been applied to production; no Worker/Pages deployment, secret change, or production data write was made.


## Update — 2026-12-05: long-rotation boundaries and D1 recovery evidence

- **ATT-003:** Web/Dart pairing now uses the scheduled end as the reference for overrun when a scheduled rotation exceeds the policy limit. Regression tests cover open 96h and 168h rotations and exact boundaries: OPEN before/just after scheduled end, MISSING_CHECK_OUT at 24h, OVERDUE_OPEN_SHIFT at 72h. No report UI or PDF code changed.
- **Web PR #204:** head `f7efed18552c1cbdc83a54a1c8f9941726e79d65`, base `main`; ready for review, not merged. Backend Check **253/253**, Frontend CI, CodeQL, Workflow Security Audit, Trivy, OSV, Secret Scanning and Dependency Review passed. See [PR #204](https://github.com/AbuNizar963/Hadir/pull/204).
- **Flutter PR #205:** head `79be6ca1b494712b713ee44384e64cced2717e8e`, base `flutter-mobile-app`; draft, not merged. `flutter analyze`, `flutter test`, cross-platform attendance contract verification and isolated backend upgrade/recovery passed on Android and iOS runners; Android APK and unsigned iOS builds were still running when this note was prepared. See [PR #205](https://github.com/AbuNizar963/Hadir/pull/205) and [Flutter App CI](https://github.com/AbuNizar963/Hadir/actions/runs/47439915112).
- **INF-001 — live D1 recovery test:** a temporary EU D1 database using the production storage backend was created with synthetic rows only. A Time Travel bookmark was captured; one row was changed, another deleted and a third inserted; restore to the bookmark returned the original two rows exactly. The temporary database was deleted after verification. No production data was exported or modified. The production `hadir` database has a current Time Travel bookmark available.
- **Backup status:** the EU-jurisdiction `hadir-d1-backups` namespace contains five SQL exports and five manifests. The latest manifest records a successful local SQLite restore, and workflow run [47379211016](https://github.com/AbuNizar963/Hadir/actions/runs/47379211016) completed successfully. The default-jurisdiction namespace with the same bucket name contains only the older bookmark manifest. The existing `deploy-api.yml` run also deployed the Worker; the new backup-only workflow is being added in PR #209 so future backups can run without deployment.
- **D1 verification limitation:** the D1 SQL API rejected `PRAGMA integrity_check` and `PRAGMA foreign_key_check` with `SQLITE_AUTH`; these checks are only claimed for the isolated SQLite CI harness, not for the live D1 drill.
- **Read-only migration inventory:** production `hadir` ledger ends at `0046`; Stage `hadir-rollout-stage-20261203` ends at `0035`; the pre-existing `hadir-restore-isolated-20261204` ends at `0036`. No migrations were applied to any of these databases. Production, Stage and existing restore-isolated databases were not modified.
- **Remaining gaps:** independent import/restore of the production SQL backup into a second remote D1 database; backup-only workflow PR #209 is ready for review and has not been run; Stage/Production migration rollout and any further Worker/Pages deployment require separate approval; fresh mobile/PDF/print visual acceptance baselines; and the other partial HR/payroll/approval requirements listed above. Durable Web replay is implemented in PR #207 (all CI passed); the shared Flutter backend contract is in PR #208 (Backend Check and Flutter App CI passed).


## Follow-up validation — 2026-12-05 (latest review branches)

- **PR #204 — long-shift Web fix:** ready for review, all Web/backend/security checks passed on `f7efed18552c1cbdc83a54a1c8f9941726e79d65`; Backend Check 253/253. Not merged.
- **PR #205 — long-shift Flutter fix:** ready for review, all Flutter App CI jobs passed on `79be6ca1b494712b713ee44384e64cced2717e8e`; `flutter analyze` and `flutter test` passed on Android/iOS, Android debug/release APKs and unsigned iOS bundle built and uploaded. Not merged.
- **PR #207 — durable Web replay:** ready for review, all checks passed on `2305528608ad9c0e263e64638283e0273bfcc558`; Backend Check 255/255 and Frontend CI (including the new local-store test) passed. Security scans and CodeQL passed. Not merged.
- **PR #208 — minimal replay contract on Flutter backend:** ready for review; Backend Check 232/232 passed and Flutter App CI passed on `4f09c360e1a72f182a706628f4fb32bf83691d70`. Not merged.
- The first Secret Scanning attempt on an intermediate PR #207 SHA failed because Gitleaks received an invalid Git revision range during rapid head updates; the latest-head Secret Scanning run passed and reported no leak finding.
- Durable Web replay is implemented on PR #207: only challenge ID/type/device/time metadata is persisted; GPS and QR are never written to browser storage. The server reconstructs proof fields from its challenge row and continues to reject mismatched QR, incomplete GPS, or GPS outside the drift limit. Expired unconfirmed attempts are retained as `expired` and are not automatically accepted.
- **Still open:** permanent SQL export in R2 and a restore from that export; Stage/Production migration rollout and Worker/Pages deployment; approved visual/PDF/print acceptance baselines; and the remaining HR/payroll/approval policy decisions. No PR was merged and no production migration or deployment was performed.


## Correction — 2026-12-05: jurisdiction-aware R2 backup verification

The R2 API exposes jurisdiction as a separate namespace. Querying the bucket without the `cf-r2-jurisdiction: eu` header returned the default-jurisdiction bucket and initially hid the EU SQL backups. The EU namespace was then queried explicitly.

- EU bucket `hadir-d1-backups`: location `EEUR`, jurisdiction `eu`; five SQL exports and five matching manifests.
- Default bucket `hadir-d1-backups`: location `WEUR`, jurisdiction `default`; one 1,083-byte bookmark manifest only.
- Latest EU SQL object: `production/hadir-d1-20261204T164404Z-47379211016-9b10c7a2061d82d2bf6505c28c3305f81efa86e5.sql`, 15,830,706 bytes, SHA-256 `1a6d629be4a50d3be4d62513d3357fb040d7ab0962160a95b5e9f7fca9e3d641`.
- Matching manifest records `restore_test: passed`. [GitHub Actions run #47379211016](https://github.com/AbuNizar963/Hadir/actions/runs/47379211016) succeeded; its backup step exported D1, uploaded and downloaded the R2 object, compared bytes, and restored into local SQLite with integrity and foreign-key checks. The same run then deployed the Worker and passed API compatibility and health checks.
- That Worker deployment occurred on 2026-12-04 at commit `9b10c7a2061d82d2bf6505c28c3305f81efa86e5`, before this session. No production deployment was run in this session.
- The production SQL export has not yet been imported into a second remote D1 database. The separate synthetic D1 Time Travel restore drill completed successfully; these are distinct proofs.
- PR #209 adds a backup-only workflow so a future SQL backup can be run without deploying the Worker. Workflow Validation passed; it is ready for review and has not been dispatched.

This correction supersedes the earlier statements in this document that no SQL export existed in R2.

## تصحيح حالة التحقق — 2026-12-05 (الرؤوس الحالية)

- PR #204 Web: `f7efed18552c1cbdc83a54a1c8f9941726e79d65`؛ Backend Check 253/253، Frontend CI، CodeQL وفحوص الأمان كلها ناجحة.
- PR #205 Flutter: `79be6ca1b494712b713ee44384e64cced2717e8e`؛ Flutter App CI اكتمل بنجاح، بما في ذلك `flutter analyze` و`flutter test` وبناء Android debug/release وiOS unsigned bundle. لا يوجد اختبار على جهاز فعلي.
- PR #207 Web replay: `7e1047a92b9d7b3cf3bc4e88880315befe17a0a4`؛ Backend 255/255 وFrontend CI وفحوص الأمان وCodeQL ناجحة.
- PR #208 Flutter backend replay: `4f09c360e1a72f182a706628f4fb32bf83691d70`؛ Backend 232/232 وFlutter App CI ناجحان.
- PR #209 backup-only workflow: أُصلح فاحص Safe-PR في commit `69d11dca65f96a7cf6a06d003fdd9dac35d4d8b4` للسماح حصراً بأمري D1 للقراءة/التصدير المحددين في workflow، مع إبقاء بقية أوامر D1 البعيدة محظورة. Backend Check وFrontend CI وWorkflow Validation وCodeQL وTrivy وOSV وSecret Scanning وDependency Review وGitHub Actions Security Audit كلها ناجحة على هذا الرأس.
- PR #206 توثيقي فقط، وفحوصه على `08931552e8f590967b607e652063aae7d85a333a` ناجحة.
- جميع طلبات السحب #204–#209 ما زالت غير مدمجة عند هذا التحديث. لم تُطبّق migrations على Stage/Production ولم يُنفذ نشر جديد. Workflow النسخ الاحتياطي اليدوي في PR #209 لم يُشغّل على الإنتاج؛ لذلك لا تُسجل نسخة جديدة نتيجة لهذا PR.



## تصحيح الحالة التنفيذية — 2026-12-05 (طلبات السحب الموحدة #211 و#212)

هذا الملحق أحدث من ملاحظات #204–#209 أعلاه، ويصحح حالة طلبات السحب بعد تجميع التغييرات. لا يحذف سجل التدقيق التاريخي ولا يعني الدمج أو النشر.

### الفروع وطلبات السحب
- طلب الويب والخلفية الموحد: [PR #211](https://github.com/AbuNizar963/Hadir/pull/211)، الفرع `integration/main-consolidated` إلى `main`، الرأس السابق لهذا التحديث `2099f9453c43bc02c7a390a9c4588dd9964a6276`.
- طلب Flutter الموحد: [PR #212](https://github.com/AbuNizar963/Hadir/pull/212)، الفرع `integration/flutter-consolidated` إلى `flutter-mobile-app`، الرأس `1fe5c8769376153293cd5338ae2011af12dc101c`.
- طلبا السحب مفتوحان وغير مدمجين. طلبات المتابعة المنفصلة #204–#210 أُغلقت بعد نقل التغييرات ذات الصلة إلى طلبي السحب الموحدين. العدد المقصود للمراجعة هو طلب واحد لكل فرع أساسي.
- لا توجد تغييرات مباشرة على `main` أو `flutter-mobile-app` نتيجة هذا التحديث.

### نطاق التغييرات المجمعة
- Web: حدود المناوبات الطويلة، تخزين وإعادة محاولة الحضور المعلقة مع حماية ملكية الموظف أثناء replay، بوابة challenge replay، اختبارات regression، workflow نسخ احتياطي يدوي إلى R2، وrunbook.
- Flutter: حدود المناوبات الطويلة، عقد challenge replay المشترك، وحماية محاولات الحضور المحفوظة من الإرسال تحت جلسة موظف آخر، مع اختبارات regression.
- لم يُشغّل workflow النسخ الاحتياطي اليدوي على الإنتاج. نجاح التحقق المحلي لملف SQL أو SQLite لا يثبت استعادة SQL إلى قاعدة D1 بعيدة مستقلة.

### CI على الرؤوس الموحدة قبل تحديث هذا الملحق
- PR #211 / Frontend CI: [47452649604](https://github.com/AbuNizar963/Hadir/actions/runs/47452649604) — نجاح، بما في ذلك اختبار durable attendance replay storage وtypecheck وlint وproduction build.
- PR #211 / Backend Check: [47452649371](https://github.com/AbuNizar963/Hadir/actions/runs/47452649371) — نجاح، بما في ذلك safe-PR guard وWorker bundle وmigration chain/recovery على SQLite معزول.
- PR #211 / CodeQL: [47452649465](https://github.com/AbuNizar963/Hadir/actions/runs/47452649465) — نجاح.
- PR #211 / Trivy: [47452649552](https://github.com/AbuNizar963/Hadir/actions/runs/47452649552) — نجاح.
- PR #211 / OSV: [47452650203](https://github.com/AbuNizar963/Hadir/actions/runs/47452650203) — نجاح.
- PR #211 / Secret Scanning: [47452649892](https://github.com/AbuNizar963/Hadir/actions/runs/47452649892) — نجاح.
- PR #211 / Dependency Review: [47452649330](https://github.com/AbuNizar963/Hadir/actions/runs/47452649330) — نجاح.
- PR #211 / Workflow Validation: [47452649521](https://github.com/AbuNizar963/Hadir/actions/runs/47452649521) — نجاح.
- PR #211 / GitHub Actions Security Audit: [47452649388](https://github.com/AbuNizar963/Hadir/actions/runs/47452649388) — نجاح.
- PR #212 / Flutter App: [47450893304](https://github.com/AbuNizar963/Hadir/actions/runs/47450893304) — نجاح؛ Android وiOS analyze/test، عقد التكافؤ، Android debug/release APK وiOS unsigned build اكتملت. خطوة حفظ التنسيق على الفرع الموثوق تخطيت لأنها ليست على الفرع الموثوق، وهذا متوقع.
- PR #212 / Backend Check: [47450893257](https://github.com/AbuNizar963/Hadir/actions/runs/47450893257) — نجاح.

### المتطلبات التي لا تزال جزئية أو غير مثبتة
- لا تزال الاستعادة من SQL backup إلى قاعدة D1 بعيدة ثانية ومعزولة غير مثبتة؛ اختبار Time Travel الاصطناعي واستعادة SQLite المحلي دليلان منفصلان ولا يحلان محلها.
- تكافؤ جميع مصادر ومسارات الحضور اليدوي والإداري والآلي وVIP والأجهزة يحتاج تغطية شاملة إضافية.
- سياسات الأجر والخصومات والعمل الإضافي والربط الكامل بالموافقات ما زالت غير مكتملة.
- baseline بصري معتمد للهاتف، ومقارنة PDF والطباعة وRTL وتعدد الصفحات لم تثبت بعد؛ لا توجد تغييرات على تصميم التقرير اليومي ضمن هذين الطلبين.
- اختبارات الأجهزة الفعلية غير مثبتة؛ بناء Android/iOS في CI لا يثبت التثبيت أو التشغيل على أجهزة حقيقية.
- لا تزال تغطية أمن النطاقات متعددة المؤسسات والفروع، وسجل التدقيق الشامل لكل العمليات، وبعض مسارات CRUD والتقارير بحاجة إلى استكمال.
- Firebase Emulator/Security Rules لا تنطبق على البنية الحالية التي تستخدم Cloudflare Workers وD1 وR2؛ يجب اختبار ضوابط المنصة الفعلية بدلاً من ادعاء اختبارات Firebase.

### حدود السلامة
لم تُنفذ migrations على D1 الإنتاجي أو Stage، ولم يُشغّل workflow النسخ الاحتياطي على الإنتاج، ولم يحدث نشر Worker أو Pages أو تطبيقات المتاجر، ولم يُدمج أي من طلبي السحب. أي خطوة إنتاجية تتطلب موافقة صريحة منفصلة.


## أحدث تصحيح — 2026-12-05 (توحيد pairing بين المنصتين)

- PR #211 رأسه البرمجي `89bd10f165d243e618cbacf579534bcf2bf61976` إلى `main`؛ Backend Check 259/259، Frontend CI، CodeQL، Trivy، OSV، Secret Scanning، Dependency Review، Workflow Validation وGitHub Actions Security Audit كلها ناجحة على هذا الرأس.
- PR #212 رأسه `270f977a0aecadeff53252361c9a0cbb95d7ed64` إلى `flutter-mobile-app`. اكتمل Backend Check بنتيجة 236/236 دون فشل.
- أثناء مراجعة التكافؤ ظهر اختلاف فعلي: فرع Flutter كان يفتقد قاعدة تأخير المناوبة الطويلة في TypeScript pairing، كما كانت القيمة الافتراضية لنافذة الانصراف مختلفة عند تغيير سياسة السماح. تم نسخ منطق pairing TypeScript المصحح إلى فرع Flutter، وتوحيد ملف `backend/test/enterprise/schedule-duration.test.ts` byte-for-byte بين الفرعين. أضيفت اختبارات لسياسة سماح مخصصة ولنافذة انصراف سالبة، وعُدّل Dart ليقص القيم السالبة إلى صفر.
- في Flutter App CI على الرأس `270f977...`: Android وiOS `flutter analyze` و`flutter test` ناجحة حتى وقت هذا التحديث، واختبار عقد التكافؤ المشترك ناجح؛ بناء Android debug/release وiOS unsigned bundle ما زال جارياً عند تسجيل هذه الحالة. راجع [Flutter App CI](https://github.com/AbuNizar963/Hadir/actions/runs/47453498271) و[Backend Check](https://github.com/AbuNizar963/Hadir/actions/runs/47453498302).
- ما زالت نتائج البناء غير مكتملة وقت هذا التسجيل، ولا يوجد تحقق على أجهزة فعلية. لا تعتبر PR #212 جاهزاً للدمج قبل اكتمال البناء والفحوص المطلوبة.
- البحث الحي يؤكد أن طلبي السحب المفتوحين فقط هما #211 و#212. لا دمج، ولا migrations على D1 الإنتاجي، ولا نشر، ولم يُشغّل workflow النسخ الاحتياطي اليدوي على الإنتاج.

## Follow-up: operational integrity and diagnostics — 2026-12-25

- **Request decision audit:** additive migration 0066_request_review_audit_context.sql records each request status transition with previous/next status, reason, actor, role and timestamp. The companion ledger is append-only, included in backup/restore required-table checks, and required by API readiness. Existing request_review_audit rows are preserved; no historical decisions are synthesized.
- **HR leave concurrency:** rejection and intermediate multi-stage approval now conditionally update the pending approval and append the matching event in one D1 batch. A stale/concurrent decision returns HTTP 409 instead of reporting a second successful decision. A regression test exercises concurrent rejection and verifies one terminal approval and one event.
- **Global settings:** general settings writes are owner-only; non-owner reads omit credential-like settings. Existing settings audit remains in the same atomic batch as setting updates. A role-boundary regression test verifies a manager cannot mutate global settings and cannot read secret values.
- **System diagnostics:** browser API requests record slow responses, timeouts, network failures and server errors with a request correlation ID. Diagnostic records are scrubbed on write and when legacy local records are read. The manager diagnostics panel supports search, severity filtering and exporting only the currently filtered, sanitized records. Worker unhandled failures emit structured JSON diagnostics and return a correlation ID.
- **Payroll boundary:** the current schema contains only minute totals, an adjustment amount and a basic status; it has no approved employee pay rates, overtime multipliers, absence/leave deduction rules, currency, rounding or payroll-period policy. No salary calculation or approval workflow was invented. Completing payroll requires an explicitly approved policy and compensation data contract; until then the existing payroll records remain read-only in the workforce response.
- **Release safety:** all changes remain on the draft review branch/PR. No merge to main, production D1 migration, production data edit, Worker deployment or Pages deployment was performed. The new migration is additive and guarded; it must still pass the final branch CI and be applied only through a separately approved migration rollout.
