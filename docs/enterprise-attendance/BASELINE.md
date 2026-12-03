# Baseline بصري للتقرير اليومي واختبار الانحدار

## الهدف

توثيق تصميم التقرير اليومي **قبل** إضافة صفحة «سجل الحركة» وإثبات أن الصفحة القائمة لم تتغير،
وإضافة وسيلة تكرارية لالتقاط اللقطات ومقارنتها.

## طريقة الالتقاط

- بناء `main` (قبل) والفرع (بعد) بنفس الإعدادات: `VITE_BASE_URL=/` و`VITE_API_URL=http://127.0.0.1:<port>`.
- خادم `vite preview` محلي + Chromium عبر Playwright، مقاس سطح المكتب 1440×1000 ثم الهاتف 390×844، لغة `ar`، منطقة `Asia/Damascus`.
- اعتراض **كل** طلبات `/api/**` ببيانات ثابتة (6 موظفين: حاضر، متأخر، حاضر، مناوبة ليلية مفتوحة،
  غياب، إجازة) — لا اتصال بخدمات الإنتاج ولا تغيير بيانات.
- لقطة كاملة للصفحة + لقطة عنصر `<main>` + PDF بمقاس A4 على سطح المكتب، ولقطتان كاملتان/عنصر `<main>` لعرض الهاتف.

السكربت: `scripts/visual-baseline/capture.mjs` (يتطلب `playwright` خارجي، انظر README المجلد).

## الملفات

| الملف | الوصف |
|---|---|
| `baseline/daily-report-before.png` | التقرير اليومي على `main` (7357d77b) |
| `baseline/daily-report-after.png` | التقرير اليومي على الفرع بعد إضافة رابط «سجل الحركة» |
| `baseline/daily-report-baseline.pdf` | نسخة PDF من التقرير اليومي |
| `baseline/enterprise-ledger.png` | صفحة سجل الحركة الجديدة `/manager/attendance-ledger` |
| `daily-report-mobile-baseline.png` (مخرج تشغيل السكربت) | لقطة التقرير اليومي عند عرض 390×844 |


ملاحظة: ملفات عرض الهاتف تُولّد في مجلد `OUT_DIR` عند إعادة التشغيل؛ لم تُسجل بعد كصور baseline معتمدة، لذلك لا تُعامل كمرجع مقارنة قبل مراجعتها بصرياً.

## نتيجة المقارنة (بكسل)

مقارنة لقطة عنصر `<main>` (1152×1480) بين `main` والفرع:

- عدد البكسلات المختلفة: **15,805** من أصل 1,704,960 بكسل (≈0.93%).
- الحدود: `(339, 83) – (1107, 153)` — **شريط التنقل فقط**، وهو موضع رابط «سجل الحركة» الجديد.
- متوسط فرق القناة: 0.43، أي فروق حواف خطوط/أيقونات فقط.
- **منطقة محتوى التقرير (تحت y=180) مطابقة تماماً** بلا أي فرق.

لذلك: التصميم المرئي للتقرير اليومي لم يتغير، والإضافة محصورة في رابط تنقل وصفحة مستقلة.

## إعادة التشغيل

```bash
cd /home/ubuntu/pw && npm i playwright && npx playwright install chromium
cd Hadir && VITE_BASE_PATH=/ VITE_API_URL=http://127.0.0.1:4173 npm run build
npx vite preview --port 4173 --strictPort &
OUT_DIR=/tmp/baseline BASE_URL=http://127.0.0.1:4173 node scripts/visual-baseline/capture.mjs
```

للمقارنة البصرية:

```bash
python3 - <<'EOF'
from PIL import Image, ImageChops
import numpy as np
a = Image.open('before.png').convert('RGB')
b = Image.open('after.png').convert('RGB')
d = np.asarray(ImageChops.difference(a, b))
print('diff pixels:', int((d.sum(axis=2) > 0).sum()))
EOF
```

## قيد مهم

هذه لقطة مبنية على بيانات وهمية ثابتة، وليست لقطة من الإنتاج. أي تغيير لاحق في التقرير اليومي
يجب أن يوقف العمل ويُطلب له موافقة صريحة قبل الدمج، وفق وثيقة المتطلبات.
