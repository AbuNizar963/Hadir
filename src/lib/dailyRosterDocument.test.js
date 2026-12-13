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
    recipient: "إلى مدير الإدارة",
    signerName: "اسم مقترح",
    signerTitle: "صفة مقترحة",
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
  assert.doesNotMatch(built.html, /نسخة معاينة|تاريخ الإصدار|اعتماد مسجل|التوقيع والختم|غير محفوظ|اسم مقترح|إلى مدير الإدارة|صفة مقترحة/);
  for (let day = 1; day <= 31; day += 1) {
    const key = `2026-12-${String(day).padStart(2, "0")}`;
    assert.equal((built.html.match(new RegExp(key, "g")) || []).length, 1, key);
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
  const firstDay = built.html.slice(built.html.indexOf('data-roster-date="2026-12-01"'));
  const order = ["نظارة", "برقيات", "محقق جنائي"].map((name) => firstDay.indexOf(name));
  assert.ok(order.every((index) => index >= 0));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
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
      position: "صفة بديلة",
      phone: "0999999999",
      notes: "ملاحظة داخلية",
      sortOrder: 0,
    }],
    template: { ...emptyRoster.template, columns: undefined },
  });
  assert.match(built.html, /اسم الموظف/);
  assert.match(built.html, /الاختصاص/);
  assert.match(built.html, /أحمد محمد/);
  assert.match(built.html, /محقق/);
  assert.match(built.html, /رقم الهاتف/);
  assert.match(built.html, /ملاحظات/);
  assert.match(built.html, /0999999999/);
  assert.match(built.html, /ملاحظة داخلية/);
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
  assert.ok(built.html.includes('<footer class="signature-area" dir="rtl"><div class="signature-label"><p>المقدم غسان صالح كنو</p><p>رئيس قسم شرطة الشهباء</p></div></footer>'));
  assert.ok(built.css.includes("width:min(48%,320px);margin:3mm auto 0 0;text-align:center"));
  assert.ok(built.css.includes(".daily-page .signature-area{margin-top:3mm;margin-right:auto;margin-left:0}"));
  assert.ok(built.css.includes("font-size:12pt;font-weight:600;line-height:1.7"));
  assert.doesNotMatch(built.html, /signature-line/);
});
