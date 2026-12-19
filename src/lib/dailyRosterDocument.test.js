import assert from "node:assert/strict";
import test from "node:test";
import { buildDailyRosterDocument } from "./dailyRosterDocument.ts";

const emptyRoster = {
  month: "2026-12",
  specialty: "تمريض، طوارئ",
  dailyPages: true,
  assignments: [],
  documentNumber: "HADIR-DYR-00000031",
  issuedAt: "2026-12-01T08:00:00.000Z",
  template: {
    dailyPages: true,
    watermark: true,
    watermarkText: "وزارة الداخلية",
    watermarkOpacity: 12,
    watermarkScale: 100,
    showWatermarkText: true,
    showLogo: true,
  },
  branding: {
    brandName: "Hadir",
    timezone: "Asia/Riyadh",
    brandLogo: "data:image/png;base64,iVBORw0KGgo=",
  },
};

test("daily roster HTML creates one A4 page for every day of a 31-day month", () => {
  const built = buildDailyRosterDocument(emptyRoster);
  const pageCount = (built.html.match(/class="document-a4-page service-report daily-page/g) || []).length;
  assert.equal(pageCount, 31);
  assert.equal((built.html.match(/class="empty-row"/g) || []).length, 31);
  assert.equal((built.html.match(/>ملاحظات<\/th>/g) || []).length, 31);
  assert.doesNotMatch(built.html, /نسخة معاينة|تاريخ الإصدار|اعتماد مسجل|التوقيع والختم|غير محفوظ|اسم مقترح|إلى مدير الإدارة|صفة مقترحة/);
  for (let day = 1; day <= 31; day += 1) {
    const key = `2026-12-${String(day).padStart(2, "0")}`;
    const printedDate = `2026/12/${String(day).padStart(2, "0")} م`;
    assert.equal((built.html.match(new RegExp(printedDate, "g")) || []).length, 1, key);
  }
  assert.match(built.css, /@page\{size:A4 portrait/);
});

test("daily roster watermark uses the Wathaeqi A4 repeating pattern behind page content", () => {
  const built = buildDailyRosterDocument(emptyRoster);
  assert.equal((built.html.match(/class="document-watermark-layer"/g) || []).length, 31);
  assert.equal((built.html.match(/class="watermark-text-row/g) || []).length, 31 * 33);
  assert.match(built.css, /font-family:'Aref Ruqaa',serif/);
  assert.match(built.html, /class="document-letterhead"/);
  assert.match(built.html, /class="document-tricolor-stars-divider"/);
  assert.match(built.css, /\.document-letterhead__row\{display:grid/);
  assert.match(built.html, /class="watermark-logo"/);
  assert.match(built.html, /class="daily-content"/);
  assert.match(built.css, /gap:6\.16mm/);
  assert.match(built.css, /translateX\(-10\.3mm\)/);
  assert.match(built.css, /font-size:11pt/);
  assert.match(built.css, /\.page-watermark \.watermark-logo\{position:absolute/);
  assert.match(built.css, /\.document-a4-page\{box-sizing:border-box/);
  assert.match(built.css, /grid-template-columns:minmax\(0,1fr\) 120px minmax\(0,1fr\)/);
});
test("daily roster date caption has one Hijri suffix and a Gregorian m suffix", () => {
  const built = buildDailyRosterDocument({
    ...emptyRoster,
    month: "2026-12",
    branding: { ...emptyRoster.branding, timezone: "Asia/Riyadh" },
  });
  assert.match(
    built.html,
    /يوم الثلاثاء الواقع في 21 جمادى الآخرة 1448 هـ الموافق 2026\/12\/01 م/,
  );
  assert.doesNotMatch(built.html, /1448 هـ هـ|2026\/12\/01 هـ/);
});

test("daily roster specialty rows follow the configured settings order", () => {
  const built = buildDailyRosterDocument({
    ...emptyRoster,
    specialtyOrder: ["نظارة", "برقيات", "محقق جنائي"],
    assignments: [
      { id: "a", rosterDate: "2026-12-01", specialty: "محقق جنائي", employeeId: "3", employeeName: "ج", sortOrder: 0 },
      { id: "b", rosterDate: "2026-12-01", specialty: "برقيات", employeeId: "2", employeeName: "ب", sortOrder: 0 },
      { id: "c", rosterDate: "2026-12-01", specialty: "نظارة", employeeId: "1", employeeName: "أ", sortOrder: 0 },
    ],
  });
  const order = ["نظارة", "برقيات", "محقق جنائي"].map((name) => built.html.indexOf(name));
  assert.ok(order.every((index) => index >= 0));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test("daily roster specialty ordering normalizes saved labels before applying settings order", () => {
  const built = buildDailyRosterDocument({
    ...emptyRoster,
    specialtyOrder: ["ضابط مناوب", "برقيات"],
    assignments: [
      { id: "telegram", rosterDate: "2026-12-01", specialty: "برقيات  ", employeeId: "2", employeeName: "الموظف الثاني", sortOrder: 0 },
      { id: "duty", rosterDate: "2026-12-01", specialty: "ضابط   مناوب", employeeId: "1", employeeName: "الموظف الأول", sortOrder: 0 },
    ],
  });
  const dutyEmployeeIndex = built.html.indexOf("الموظف الأول");
  const telegramEmployeeIndex = built.html.indexOf("الموظف الثاني");
  assert.ok(dutyEmployeeIndex >= 0);
  assert.ok(telegramEmployeeIndex >= 0);
  assert.ok(dutyEmployeeIndex < telegramEmployeeIndex);
});

test("daily roster prints employee, specialty, phone, and notes", () => {
  const built = buildDailyRosterDocument({
    ...emptyRoster,
    assignments: [{
      id: "assignment-1",
      rosterDate: "2026-12-03",
      specialty: "محقق",
      employeeId: "employee-1",
      employeeName: "أحمد محمد",
      jobRole: "مقدم",
      position: "صفة بديلة",
      phone: "0999999999",
      notes: "ملاحظة داخلية",
      sortOrder: 0,
    }],
    template: { ...emptyRoster.template, columns: undefined },
  });
  assert.match(built.html, /الاسم الثلاثي/);
  assert.match(built.html, /الاختصاص/);
  assert.match(built.html, /أحمد محمد/);
  assert.match(built.html, /مقدم/);
  assert.match(built.html, /محقق/);
  assert.match(built.html, /رقم الهاتف/);
  assert.match(built.html, /ملاحظات/);
  assert.match(built.html, /0999999999/);
  assert.match(built.html, /ملاحظة داخلية/);
});

test("daily roster sizes columns to content and keeps an empty notes column", () => {
  const built = buildDailyRosterDocument({
    ...emptyRoster,
    assignments: [{
      id: "wide-name",
      rosterDate: "2026-12-01",
      specialty: "محقق",
      employeeId: "1",
      employeeName: "أحمد عبد الباسط الأحمد",
      jobRole: "مقدم",
      phone: "0999999999",
      notes: "",
    }],
  });
  const colgroup = built.html.match(/<colgroup>(.*?)<\/colgroup>/)?.[1] || "";
  assert.match(colgroup, /^<col><col><col><col><col><col>$/);
  assert.doesNotMatch(colgroup, /style="width:/);
  assert.match(built.html, /<th class="jobRole-cell">الرتبة<\/th>/);
  assert.match(built.css, /\.daily-page table\{font-size:10\.5pt;table-layout:auto\}/);
  assert.match(built.css, /\.daily-page th,\.daily-page td\{width:auto!important;white-space:nowrap;overflow-wrap:normal;word-break:keep-all\}/);
  assert.match(built.css, /\.daily-page td\.phone-cell\{white-space:nowrap;direction:ltr;unicode-bidi:isolate;overflow-wrap:normal;word-break:keep-all\}/);
  assert.match(built.css, /\.daily-page td\.position-cell\{white-space:nowrap;overflow-wrap:normal;word-break:keep-all\}/);
});

test("daily roster signature matches Wathaeqi two-line order, placement, and typography", () => {
  const built = buildDailyRosterDocument({
    ...emptyRoster,
    template: {
      ...emptyRoster.template,
      signerRank: "المقدم",
      signerName: "غسان صالح كنو",
      signerRole: "رئيس قسم شرطة",
      signerUnit: "الشهباء",
    },
  });
  assert.ok(built.html.includes('<footer class="signature-area" dir="rtl"><div class="signature-label" style="font-family:\'Amiri\';font-size:16pt;font-weight:700;"><p>المقدم غسان صالح كنو</p><p>رئيس قسم شرطة الشهباء</p></div></footer>'));
  assert.ok(built.css.includes("width:min(48%,320px);margin:3mm auto 0 0;text-align:center"));
  assert.ok(built.css.includes(".daily-page .signature-area{margin-top:3mm;margin-right:auto;margin-left:0}"));
  assert.ok(built.css.includes("font-size:12pt;font-weight:600;line-height:1.7"));
  assert.doesNotMatch(built.html, /signature-line/);
});

test("document typography controls each section independently and keeps both dates together", () => {
  const built = buildDailyRosterDocument({
    ...emptyRoster,
    template: {
      ...emptyRoster.template,
      sectionTypography: {
        header: { fontFamily: "Aref Ruqaa", fontSize: 12, fontWeight: "400" },
        table: { fontFamily: "Amiri", fontSize: 11, fontWeight: "700" },
        text: { fontFamily: "Aref Ruqaa", fontSize: 18, fontWeight: "400" },
        date: { fontFamily: "Amiri", fontSize: 16, fontWeight: "400" },
      },
    },
  });
  assert.match(built.html, /class="document-letterhead" dir="rtl" style="font-family:'Aref Ruqaa';font-size:12pt;font-weight:400;"/);
  assert.match(built.html, /class="daily-date-value" style="font-family:'Amiri';font-size:16pt;font-weight:400;/);
  assert.match(built.html, /<table style="font-family:'Amiri';font-size:11pt;font-weight:700;">/);
  assert.match(built.html, /class="daily-document-title" style="font-family:'Aref Ruqaa';font-size:18pt;font-weight:400;"/);
  assert.match(built.css, /table th,table td\{font:inherit\}/);
});

test("legacy specialty filters and column selections no longer hide document content", () => {
  const built = buildDailyRosterDocument({
    ...emptyRoster,
    template: { ...emptyRoster.template, visiblePositions: ["اختصاص واحد"], columns: ["name"] },
    assignments: [
      { id: "one", rosterDate: "2026-12-01", specialty: "اختصاص واحد", employeeId: "1", employeeName: "الموظف الأول" },
      { id: "two", rosterDate: "2026-12-01", specialty: "اختصاص آخر", employeeId: "2", employeeName: "الموظف الثاني" },
    ],
  });
  assert.match(built.html, /الموظف الأول/);
  assert.match(built.html, /الموظف الثاني/);
  assert.match(built.html, /الاسم الثلاثي/);
  assert.match(built.html, /الاختصاص/);
  assert.match(built.html, /رقم الهاتف/);
  assert.match(built.html, /<th class="notes-cell">ملاحظات<\/th>/);
});

test("daily roster sizes cells to content, keeps phone numbers on one line, and uses compact professional cell padding", () => {
  const built = buildDailyRosterDocument({
    ...emptyRoster,
    assignments: [
      {
        id: "phone-one-line",
        rosterDate: "2026-12-01",
        specialty: "برقيات",
        employeeId: "1",
        employeeName: "عبد الحميد نزار محمد القدور",
        phone: "0940099320",
        notes: "—",
      },
      {
        id: "short-specialty",
        rosterDate: "2026-12-01",
        specialty: "نظارة",
        employeeId: "2",
        employeeName: "فادي محمود سباط",
        phone: "0932363880",
        notes: "—",
      },
    ],
  });
  assert.match(built.html, /<td class="phone-cell"><bdi dir="ltr">0940099320<\/bdi><\/td>/);
  assert.match(built.html, /<td class="phone-cell"><bdi dir="ltr">0932363880<\/bdi><\/td>/);
  assert.match(built.css, /\.daily-page td\.phone-cell\{white-space:nowrap;direction:ltr;unicode-bidi:isolate;overflow-wrap:normal;word-break:keep-all\}/);
  assert.match(built.css, /\.daily-page th,\.daily-page td\{padding:1\.8mm 2\.2mm;line-height:1\.35;text-align:center!important;vertical-align:middle!important;box-sizing:border-box\}/);
});

test("daily roster header cells use matching column widths and remain on one line", () => {
  const built = buildDailyRosterDocument({
    ...emptyRoster,
    assignments: [{
      id: "header-sizing",
      rosterDate: "2026-12-01",
      specialty: "نظارة",
      employeeId: "1",
      employeeName: "أ",
      phone: "—",
      notes: "—",
    }],
  });
  assert.match(built.html, /<th class="name-cell">الاسم الثلاثي<\/th>/);
  assert.match(built.html, /<th class="jobRole-cell">الرتبة<\/th>/);
  assert.match(built.html, /<th class="position-cell">الاختصاص<\/th>/);
  assert.match(built.html, /<th class="phone-cell">رقم الهاتف<\/th>/);
  assert.match(built.html, /<th class="notes-cell">ملاحظات<\/th>/);
  assert.match(built.css, /\.daily-page thead th\{white-space:nowrap;text-align:center;overflow-wrap:normal;word-break:keep-all\}/);
});

test("daily roster watermark text uses its own typography settings", () => {
  const built = buildDailyRosterDocument({
    ...emptyRoster,
    template: {
      ...emptyRoster.template,
      watermarkText: "علامة أمنية",
      sectionTypography: {
        watermark: { fontFamily: "Amiri", fontSize: 15, fontWeight: "700" },
      },
    },
  });
  assert.match(built.html, /<span style="font-family:'Amiri';font-size:15pt;font-weight:700;">علامة أمنية<\/span>/);
  assert.match(built.html, /class="watermark-text-pattern"/);
});
