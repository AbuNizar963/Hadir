import type { DailyRosterAssignment } from "@/lib/backend";
import { generateProfessionalReportPdf } from "@/lib/professionalPdf";
import { createSpecialtyOrderIndex, normalizeSpecialtyOrderKey } from "@/lib/specialtyOrder";

export type DailyRosterDocumentSnapshot = {
  id?: number | string;
  documentNumber?: string;
  month: string;
  specialty: string;
  snapshotJson?: string;
  issuedAt?: string;
  issuedBy?: string;
};

type RosterTemplate = {
  title?: string;
  columns?: Array<"name" | "jobRole" | "position" | "phone" | "notes">;
  headerRight?: string;
  headerLeft?: string;
  dailyPages?: boolean;
  recipient?: string;
  signerRank?: string;
  signerName?: string;
  signerRole?: string;
  signerUnit?: string;
  signerTitle?: string;
  watermark?: boolean;
  watermarkText?: string;
  watermarkOpacity?: number;
  watermarkScale?: number;
  showLogo?: boolean;
  showWatermarkText?: boolean;
  visiblePositions?: string[];
  sectionTypography?: Partial<Record<"header" | "table" | "text" | "date" | "watermark", {
    fontFamily?: "Amiri" | "Aref Ruqaa";
    fontSize?: number;
    fontWeight?: "400" | "700";
  }>>;
};

type RosterBranding = {
  brandName?: string;
  brandLogo?: string | null;
  companyName?: string;
  departmentName?: string;
  timezone?: string;
};

export type DailyRosterDocumentContent = {
  month: string;
  specialty: string;
  assignments: DailyRosterAssignment[];
  specialtyOrder?: string[];
  documentNumber?: string;
  issuedAt?: string;
  dailyPages?: boolean;
  template?: RosterTemplate;
  branding?: RosterBranding;
};

export type BuiltDailyRosterDocument = {
  html: string;
  css: string;
  filename: string;
};

const COLUMN_LABELS = {
  name: "الاسم الثلاثي",
  jobRole: "الرتبة",
  position: "الاختصاص",
  phone: "رقم الهاتف",
  notes: "ملاحظات",
} as const;

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeLines(value: unknown): string {
  return escapeHtml(value).replace(/\r\n|\r|\n/g, "<br>");
}

function dateFromKey(dateKey: string): Date {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day, 12));
}

function formatDate(dateKey: string, timezone = "Asia/Damascus"): string {
  return new Intl.DateTimeFormat("ar-SY-u-ca-gregory-nu-latn", {
    weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone: timezone,
  }).format(dateFromKey(dateKey));
}

function formatHijriDate(dateKey: string, timezone = "Asia/Damascus"): string {
  return new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura-nu-latn", {
    year: "numeric", month: "long", day: "numeric", timeZone: timezone,
  }).format(dateFromKey(dateKey));
}

function formatDailyCaptionDate(dateKey: string, timezone = "Asia/Damascus"): string {
  const date = dateFromKey(dateKey);
  const weekday = new Intl.DateTimeFormat("ar-SY-u-ca-gregory", {
    weekday: "long",
    timeZone: timezone,
  }).format(date);
  const hijriDate = formatHijriDate(dateKey, timezone).replace(/[\u200e\u200f\u202a-\u202e]/g, "").replace(/\s*هـ\.?\s*$/u, "").trim();
  const gregorianDate = dateKey.replace(/-/g, "/");
  return `يوم ${weekday} الواقع في ${hijriDate} هـ الموافق ${gregorianDate} م`;
}

function safeLogoUrl(value: unknown): string {
  const url = String(value ?? "").trim();
  if (/^https:\/\//i.test(url) || /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(url)) {
    return url;
  }
  return "";
}

function defaultColumns(columns: RosterTemplate["columns"]): Array<keyof typeof COLUMN_LABELS> {
  void columns;
  return Object.keys(COLUMN_LABELS) as Array<keyof typeof COLUMN_LABELS>;
}

function monthDateKeys(month: string): string[] {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return [];
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  if (monthNumber < 1 || monthNumber > 12) return [];
  const count = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return Array.from({ length: count }, (_, index) => `${match[1]}-${match[2]}-${String(index + 1).padStart(2, "0")}`);
}

function rosterPosition(row: DailyRosterAssignment): string {
  return String(row.specialty || row.position || "").trim() || "—";
}

export function buildDailyRosterDocument(
  input: DailyRosterDocumentContent,
): BuiltDailyRosterDocument {
  const template = input.template || {};
  const branding = input.branding || {};
  const timezone = branding.timezone || "Asia/Damascus";
  const specialtyOrder = Array.isArray(input.specialtyOrder)
    ? input.specialtyOrder.map(String)
    : [];
  const specialtyOrderIndex = createSpecialtyOrderIndex(specialtyOrder);
  const rows = [...input.assignments].sort(
    (left, right) => left.rosterDate.localeCompare(right.rosterDate)
      || (specialtyOrderIndex.get(normalizeSpecialtyOrderKey(left.specialty || "")) ?? Number.MAX_SAFE_INTEGER)
        - (specialtyOrderIndex.get(normalizeSpecialtyOrderKey(right.specialty || "")) ?? Number.MAX_SAFE_INTEGER)
      || String(left.specialty).localeCompare(String(right.specialty), "ar")
      || Number(left.sortOrder || 0) - Number(right.sortOrder || 0)
      || String(left.employeeName || "").localeCompare(String(right.employeeName || ""), "ar"),
  );
  const allColumns = defaultColumns(template.columns);
  // Keep the Notes column visible even when every note cell is empty.
  const columns = allColumns;
  const title = String(template.title || "جدول المناوبات اليومية").trim() || "جدول المناوبات اليومية";
  const recipient = String(template.recipient || "").trim();
  const signerRank = String(template.signerRank || "").trim();
  const signerName = String(template.signerName || "").trim();
  const signerRole = String(template.signerRole || template.signerTitle || "").trim();
  const signerUnit = String(template.signerUnit || "").trim();
  const signatureFirstLine = [signerRank, signerName].filter(Boolean).join(" ");
  const signatureSecondLine = [signerRole, signerUnit].filter(Boolean).join(" ");
  const hasSignature = Boolean(signatureFirstLine || signatureSecondLine);
  const defaultTypography = {
    header: { fontFamily: "Amiri" as const, fontSize: 10, fontWeight: "700" as const },
    table: { fontFamily: "Amiri" as const, fontSize: 10.5, fontWeight: "400" as const },
    text: { fontFamily: "Amiri" as const, fontSize: 16, fontWeight: "700" as const },
    date: { fontFamily: "Amiri" as const, fontSize: 14, fontWeight: "700" as const },
    watermark: { fontFamily: "Aref Ruqaa" as const, fontSize: 11, fontWeight: "400" as const },
  };
  const legacyDate = {
    fontFamily: (template as RosterTemplate & { dateFontFamily?: "Amiri" | "Aref Ruqaa" }).dateFontFamily === "Aref Ruqaa" ? "Aref Ruqaa" : "Amiri",
    fontSize: Math.max(8, Math.min(24, Number((template as RosterTemplate & { dateFontSize?: number }).dateFontSize ?? 14))),
    fontWeight: (template as RosterTemplate & { dateFontWeight?: "400" | "700" }).dateFontWeight === "400" ? "400" : "700",
  };
  const typography = {
    header: { ...defaultTypography.header, ...template.sectionTypography?.header },
    table: { ...defaultTypography.table, ...template.sectionTypography?.table },
    text: { ...defaultTypography.text, ...template.sectionTypography?.text },
    date: { ...defaultTypography.date, ...legacyDate, ...template.sectionTypography?.date },
    watermark: { ...defaultTypography.watermark, ...template.sectionTypography?.watermark },
  };
  const textStyle = (section: keyof typeof typography) => {
    const style = typography[section];
    const fontFamily = style.fontFamily === "Aref Ruqaa" ? "Aref Ruqaa" : "Amiri";
    const fontSize = Math.max(8, Math.min(24, Number(style.fontSize)));
    const fontWeight = style.fontWeight === "400" ? "400" : "700";
    return `font-family:'${fontFamily}';font-size:${fontSize}pt;font-weight:${fontWeight};`;
  };
  const headerTextStyle = textStyle("header");
  const tableTextStyle = textStyle("table");
  const bodyTextStyle = textStyle("text");
  const dateTextStyle = `${textStyle("date")}direction:rtl;unicode-bidi:isolate;`;
  const watermarkTextStyle = textStyle("watermark");
  const brandName = String(branding.brandName || "حاضِر").trim();
  const companyName = String(branding.companyName || "").trim();
  const departmentName = String(branding.departmentName || "").trim();
  const defaultHeader = [companyName, departmentName, brandName].filter(Boolean).join(" · ");
  const headerRight = String(template.headerRight || defaultHeader).trim();
  const headerLeft = String(template.headerLeft || "").trim();
  const logoUrl = safeLogoUrl(branding.brandLogo);
  const documentNumber = String(input.documentNumber || "").trim();
  const dailyPages = input.dailyPages === true || template.dailyPages === true;
  const pageRows = rows.map((row, index) => {
    const valueFor = (column: keyof typeof COLUMN_LABELS) => {
      if (column === "name") return row.employeeName || "—";
      if (column === "jobRole") return row.jobRole || "—";
      if (column === "position") return rosterPosition(row);
      if (column === "phone") return row.phone || "—";
      return row.notes || "—";
    };
    return `<tr><td class="row-number">${index + 1}</td><td class="date-cell"><strong>${escapeHtml(formatDate(row.rosterDate, timezone))}</strong><br><span>${escapeHtml(row.rosterDate)}</span></td>${columns.map((column) => `<td>${escapeLines(valueFor(column))}</td>`).join("")}</tr>`;
  }).join("");
  const emptyRow = `<tr><td colspan="${columns.length + 2}" class="empty-row">&nbsp;</td></tr>`;
  const watermarkText = String(template.watermarkText || (dailyPages ? "وزارة الداخلية" : "")).trim();
  const opacity = Math.max(0, Math.min(30, Number(template.watermarkOpacity ?? (dailyPages ? 12 : 5)))) / 100;
  const scale = Math.max(40, Math.min(180, Number(template.watermarkScale ?? 100))) / 100;
  const showLogo = template.showLogo !== false && !!logoUrl;
  const showWatermark = template.watermark !== false && template.showWatermarkText !== false && !!watermarkText;
  const dailyKeys = dailyPages ? monthDateKeys(input.month) : [];
  const dailyMarkup = dailyPages ? dailyKeys.map((dateKey, pageIndex) => {
    const dayRows = rows.filter((row) => row.rosterDate === dateKey).sort(
      (left, right) =>
        (specialtyOrderIndex.get(normalizeSpecialtyOrderKey(left.specialty || "")) ?? Number.MAX_SAFE_INTEGER)
          - (specialtyOrderIndex.get(normalizeSpecialtyOrderKey(right.specialty || "")) ?? Number.MAX_SAFE_INTEGER)
        || String(left.specialty || "").localeCompare(String(right.specialty || ""), "ar")
        || Number(left.sortOrder || 0) - Number(right.sortOrder || 0)
        || String(left.employeeName || "").localeCompare(String(right.employeeName || ""), "ar"),
    );
    const dailyRows = dayRows.map((row, index) => {
      const valueFor = (column: keyof typeof COLUMN_LABELS) => {
        if (column === "name") return row.employeeName || "—";
        if (column === "jobRole") return row.jobRole || "—";
        if (column === "position") return rosterPosition(row);
        if (column === "phone") return row.phone || "—";
        return row.notes || "—";
      };
      return `<tr><td class="row-number">${index + 1}</td>${columns.map((column) => column === "phone"
        ? `<td class="phone-cell"><bdi dir="ltr">${escapeHtml(valueFor(column))}</bdi></td>`
        : `<td class="${column}-cell">${escapeLines(valueFor(column))}</td>`).join("")}</tr>`;
    }).join("");
    const dailyEmpty = `<tr><td colspan="${columns.length + 1}" class="empty-row">&nbsp;</td></tr>`;
    const watermark = showWatermark || showLogo
      ? `<div class="document-watermark-layer" aria-hidden="true" style="--document-watermark-opacity:${opacity};--document-watermark-scale:${scale}"><div class="page-watermark" style="top:0;width:100%;height:100%;">${showWatermark ? `<div class="watermark-text-pattern">${Array.from({ length: 33 }, (_, rowIndex) => `<div class="watermark-text-row${rowIndex % 2 ? " watermark-text-row-offset" : ""}">${Array.from({ length: 13 }, () => `<span style="${watermarkTextStyle}">${escapeHtml(watermarkText)}</span>`).join("")}</div>`).join("")}</div>` : ""}${showLogo ? `<img class="watermark-logo" src="${escapeHtml(logoUrl)}" alt="">` : ""}</div></div>`
      : "";
    return `<section class="document-a4-page service-report daily-page${pageIndex === dailyKeys.length - 1 ? " last-daily-page" : ""}" dir="rtl">${watermark}<div class="daily-content"><header class="document-letterhead" dir="rtl" style="${headerTextStyle}"><div class="document-letterhead__row"><div class="document-letterhead__cell document-letterhead__side document-letterhead__side--right" dir="rtl">${escapeLines(headerRight).split("<br>").map((line) => `<p class="document-letterhead__side-line">${line || "&nbsp;"}</p>`).join("")}</div><div class="document-letterhead__cell document-letterhead__logo-cell">${showLogo ? `<img src="${escapeHtml(logoUrl)}" alt="الشعار الرسمي" width="120" height="120">` : ""}</div><div class="document-letterhead__cell document-letterhead__side document-letterhead__side--left" dir="ltr">${escapeLines(headerLeft).split("<br>").map((line) => `<p class="document-letterhead__side-line">${line || "&nbsp;"}</p>`).join("")}</div></div><div class="document-tricolor-stars-divider"><span class="document-tricolor-stars-divider__line document-tricolor-stars-divider__line--black"></span><svg class="document-tricolor-stars-divider__stars" viewBox="0 0 58 18" aria-hidden="true" focusable="false"><path d="M8.5 1.2 10.4 6l5.8.4-4.4 3.7 1.4 5.6-4.7-3-4.7 3 1.4-5.6L.8 6.4 6.6 6l1.9-4.8Z"/><path d="M29 1.2 30.9 6l5.8.4-4.4 3.7 1.4 5.6-4.7-3-4.7 3 1.4-5.6-4.4-3.7 5.8-.4L29 1.2Z"/><path d="M49.5 1.2 51.4 6l5.8.4-4.4 3.7 1.4 5.6-4.7-3-4.7 3 1.4-5.6-4.4-3.7 5.8-.4 1.9-4.8Z"/></svg><span class="document-tricolor-stars-divider__line document-tricolor-stars-divider__line--green"></span></div></header>${recipient ? `<p class="recipient-line" style="${bodyTextStyle}">${escapeLines(recipient)}</p>` : ""}${title ? `<h1 class="daily-document-title" style="${bodyTextStyle}">${escapeLines(title)}</h1>` : ""}<section class="table-wrap"><table style="${tableTextStyle}"><colgroup><col>${columns.map(() => "<col>").join("")}</colgroup><caption class="daily-date"><span class="daily-date-value" style="${dateTextStyle}">${escapeHtml(formatDailyCaptionDate(dateKey, timezone))}</span></caption><thead><tr><th class="row-number">م</th>${columns.map((column) => `<th class="${column}-cell">${escapeHtml(COLUMN_LABELS[column])}</th>`).join("")}</tr></thead><tbody>${dailyRows || dailyEmpty}</tbody></table></section>${hasSignature ? `<footer class="signature-area" dir="rtl"><div class="signature-label" style="${bodyTextStyle}">${signatureFirstLine ? `<p>${escapeLines(signatureFirstLine)}</p>` : ""}${signatureSecondLine ? `<p>${escapeLines(signatureSecondLine)}</p>` : ""}</div></footer>` : ""}</div></section>`;
  }).join("") : "";
  const html = dailyPages
    ? `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · ${escapeHtml(input.month)}</title></head><body><main class="daily-document" dir="rtl">${dailyMarkup}</main></body></html>`
    : `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · ${escapeHtml(input.month)}</title></head><body><main class="service-report" dir="rtl"><div class="watermark" aria-hidden="true">${showLogo ? `<img src="${escapeHtml(logoUrl)}" alt="">` : ""}${showWatermark ? `<span>${escapeHtml(watermarkText)}</span>` : ""}</div><header class="letterhead" style="${headerTextStyle}"><div class="letterhead-row"><div class="header-side header-right">${escapeLines(headerRight) || "&nbsp;"}</div>${showLogo ? `<img class="header-logo" src="${escapeHtml(logoUrl)}" alt="شعار الشركة">` : `<div class="header-logo-placeholder" aria-hidden="true"></div>`}<div class="header-side header-left" dir="ltr">${escapeLines(headerLeft) || "&nbsp;"}</div></div><div class="tricolor-divider" aria-hidden="true"><span class="line-black"></span><svg viewBox="0 0 58 18"><path d="M8.5 1.2 10.4 6l5.8.4-4.4 3.7 1.4 5.6-4.7-3-4.7 3 1.4-5.6L.8 6.4 6.6 6l1.9-4.8Z"/><path d="M29 1.2 30.9 6l5.8.4-4.4 3.7 1.4 5.6-4.7-3-4.7 3-4.7 3 1.4-5.6-4.4-3.7 5.8-.4L29 1.2Z"/><path d="M49.5 1.2 51.4 6l5.8.4-4.4 3.7 1.4 5.6-4.7-3-4.7 3 5.8-.4 1.9-4.8Z"/></svg><span class="line-green"></span></div></header><section class="table-wrap"><table style="${tableTextStyle}"><thead><tr><th class="row-number">م</th><th>اليوم والتاريخ</th>${columns.map((column) => `<th>${escapeHtml(COLUMN_LABELS[column])}</th>`).join("")}</tr></thead><tbody>${pageRows || emptyRow}</tbody></table></section></main></body></html>`;
  const css = `@font-face{font-family:Amiri;src:url('${typeof window !== "undefined" ? window.location.origin : ""}/fonts/amiri-regular.ttf') format('truetype');font-weight:400;font-display:swap}@font-face{font-family:Amiri;src:url('${typeof window !== "undefined" ? window.location.origin : ""}/fonts/amiri-bold.ttf') format('truetype');font-weight:700;font-display:swap}@font-face{font-family:'Aref Ruqaa';src:url('${typeof window !== "undefined" ? window.location.origin : ""}/fonts/ArefRuqaa-Regular.ttf') format('truetype');font-weight:400;font-display:swap}@page{size:A4 portrait;margin:12mm}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#eef2f7;color:#111827;font-family:Amiri,"IBM Plex Sans Arabic","Cairo",serif;font-size:11pt;line-height:1.6}.service-report{position:relative;isolation:isolate;overflow:hidden;width:100%;min-height:273mm;margin:0 auto;padding:0;background:#fff;color:#111827}.watermark{position:fixed;inset:0;z-index:-1;display:flex;align-items:center;justify-content:center;overflow:hidden;pointer-events:none;opacity:${opacity};print-color-adjust:exact;-webkit-print-color-adjust:exact}.watermark img{position:absolute;width:80%;height:80%;object-fit:contain;opacity:.35;transform:scale(${scale});filter:grayscale(1)}.watermark span{font-size:32pt;font-weight:700;white-space:nowrap;transform:rotate(-28deg) scale(${scale});color:#64748b;opacity:.22}.letterhead,.table-wrap,.document-notes,.signature-area{position:relative;z-index:1}.letterhead{break-inside:avoid;page-break-inside:avoid}.letterhead-row{display:grid;grid-template-columns:minmax(0,1fr) 26mm minmax(0,1fr);align-items:center;gap:4mm;min-height:26mm;font-size:10.5pt;font-weight:700;line-height:1.55}.header-side{white-space:pre-wrap;overflow-wrap:anywhere}.letterhead .letterhead-row{font:inherit}.letterhead .header-side{font:inherit}.header-right{text-align:right;direction:rtl}.header-left{text-align:left;direction:ltr}.header-logo,.header-logo-placeholder{width:26mm;height:26mm;object-fit:contain;margin:auto}.tricolor-divider{display:flex;align-items:center;gap:3mm;margin:2mm 0 3mm;direction:ltr}.tricolor-divider span{height:1mm;flex:1}.line-black{background:#111827}.line-green{background:#16824a}.tricolor-divider svg{width:16mm;height:5mm;flex:0 0 16mm;fill:#c91111}.document-meta{display:flex;flex-wrap:wrap;justify-content:space-between;gap:1mm 8mm;font-size:10pt;font-weight:700;direction:rtl}.document-meta p{margin:0}.document-meta bdi{direction:ltr;unicode-bidi:isolate}.preview-label{color:#92400e}h1{text-align:center;font-size:17pt;line-height:1.35;margin:5mm 0 1mm;overflow-wrap:anywhere}.scope-line{text-align:center;margin:0 0 5mm;font-size:11pt;font-weight:700;overflow-wrap:anywhere}.table-wrap{width:100%;overflow:visible}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:10.5pt}thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}th,td{border:0.3mm solid #334155;padding:2.5mm 2mm;text-align:center;vertical-align:middle;overflow-wrap:anywhere;word-break:normal}th{background:#e8eef5;font-weight:700;print-color-adjust:exact;-webkit-print-color-adjust:exact}.row-number{width:9mm}.date-cell{width:37mm;font-size:9pt}.date-cell span{font-size:8.5pt;direction:ltr;unicode-bidi:isolate;display:inline-block;color:#475569}.empty-row{padding:10mm 3mm;color:#475569}.document-notes{margin-top:5mm;padding-top:2mm;border-top:0.25mm solid #cbd5e1;font-size:9pt;color:#334155;break-inside:avoid;page-break-inside:avoid}.document-notes p{margin:1mm 0}.approval-note{font-weight:700}.signature-area{width:min(48%,320px);margin:3mm auto 0 0;text-align:center;break-inside:avoid;page-break-inside:avoid}.signature-label{font-size:12pt;font-weight:600;line-height:1.7}.signature-label p{margin:0}.signature-label p+p{margin-top:1mm}@media screen{.service-report{max-width:186mm;min-height:273mm;margin:8mm auto;padding:12mm;box-shadow:0 8px 28px rgba(15,23,42,.12)}body{padding:1px 0 20px}}@media print{html,body{background:#fff}.service-report{width:auto;min-height:0;margin:0;padding:0;box-shadow:none}.watermark{position:fixed}}${dailyPages ? `.daily-document{width:100%}.daily-page{position:relative;isolation:isolate;overflow:hidden;width:100%;height:273mm;min-height:273mm;margin:0 auto;padding:0;background:#fff;break-after:page;page-break-after:always}.daily-page.last-daily-page{break-after:auto;page-break-after:auto}.daily-content{position:relative;z-index:1}.daily-page .watermark.daily-watermark{position:absolute;inset:0;z-index:0;display:block;opacity:1;overflow:hidden}.watermark-grid{position:absolute;inset:0;display:grid;grid-template-rows:repeat(33,minmax(0,1fr));align-items:center;justify-items:stretch;overflow:hidden}.watermark-row{display:grid;grid-template-columns:repeat(13,minmax(0,1fr));align-items:center;justify-items:center;white-space:nowrap}.watermark-row.shifted{transform:translateX(3mm)}.watermark-row span{display:block;color:#73777d;font-family:'Aref Ruqaa',serif;font-size:7pt;font-weight:400;line-height:1;opacity:1;transform:scale(${scale});white-space:nowrap}.daily-page .watermark-logo{position:absolute;top:50%;left:50%;width:45%;height:45%;object-fit:contain;opacity:1;transform:translate(-50%,-50%) scale(${scale});filter:grayscale(1)}.daily-page .letterhead,.daily-page .table-wrap,.daily-page .document-notes,.daily-page .signature-area{z-index:1}.daily-date{display:flex;align-items:center;justify-content:center;gap:8mm;margin:0 0 4mm;padding:3mm;border-bottom:.4mm solid #64748b;font-size:14pt;font-weight:700;text-align:center}.daily-date bdi{direction:ltr;unicode-bidi:isolate;font-size:11pt;margin-inline-start:8mm}.daily-page table{font-size:10.5pt;table-layout:auto}.daily-page th,.daily-page td{padding:1.8mm 2.2mm;line-height:1.35;text-align:center!important;vertical-align:middle!important;box-sizing:border-box}.daily-page th,.daily-page td{width:auto!important;white-space:nowrap;overflow-wrap:normal;word-break:keep-all}.daily-page thead th{white-space:nowrap;text-align:center;overflow-wrap:normal;word-break:keep-all}.daily-page td.phone-cell{white-space:nowrap;direction:ltr;unicode-bidi:isolate;overflow-wrap:normal;word-break:keep-all}.daily-page td.phone-cell bdi{display:inline-block;white-space:nowrap;direction:ltr;unicode-bidi:isolate}.daily-page td.position-cell{white-space:nowrap;overflow-wrap:normal;word-break:keep-all}.daily-page .recipient-line{margin:5mm 0 1mm;text-align:center;font-size:17pt;line-height:1.35;font-weight:700;overflow-wrap:anywhere}.daily-page .signature-area{margin-top:3mm;margin-right:auto;margin-left:0}.daily-page .signature-label{font-size:12pt;font-weight:600;line-height:1.7}@media screen{.daily-page{max-width:186mm;margin:8mm auto;padding:12mm;box-shadow:0 8px 28px rgba(15,23,42,.12)}.daily-content{min-height:249mm}}@media print{.daily-page{width:auto;height:273mm;min-height:273mm;margin:0;padding:0;box-shadow:none}.daily-content{min-height:0}}` : ""}@page{size:A4 portrait;margin:0}.service-report,.daily-page{width:210mm;min-height:297mm;padding:10mm}.letterhead-row{grid-template-columns:minmax(0,1fr) 120px minmax(0,1fr);gap:.5rem;min-height:120px}.header-logo,.header-logo-placeholder{width:120px;height:120px}.header-side{font-size:10pt;line-height:1.4}.tricolor-divider{gap:.38rem;min-height:.8rem;margin-top:.2rem}.tricolor-divider span{height:.25rem;clip-path:polygon(0 42%,100% 0,100% 100%,0 58%)}.line-green{background:#04993d;clip-path:polygon(0 0,100% 42%,100% 58%,0 100%)}.tricolor-divider svg{width:2.7rem;height:.82rem;flex:0 0 2.7rem}.watermark-grid{inset:2.4mm 3.2mm 3mm;display:flex;flex-direction:column;align-items:center;justify-content:space-between;gap:0;opacity:${opacity}}.watermark-row{display:flex;width:max-content;gap:6.16mm;white-space:nowrap}.watermark-row.shifted{transform:translateX(-10.3mm)}.watermark-row span{font-family:ArefRuqaa,serif;font-size:11pt;line-height:1}.daily-page .watermark-logo{width:93.75%;height:93.75%;opacity:${opacity};filter:none}.daily-page .watermark-row span{font-family:ArefRuqaa,serif;font-size:11pt}.daily-date{caption-side:top;display:table-caption;text-align:center;margin:0 0 4mm;padding:3mm;border-bottom:.4mm solid #64748b;font-size:14pt;font-weight:700}.daily-date bdi{direction:ltr;unicode-bidi:isolate;font-size:11pt}@media screen{.service-report,.daily-page{width:210mm;height:297mm;min-height:297mm;max-width:210mm;margin:8mm auto;padding:10mm;box-shadow:0 1px 6px rgb(15 23 42 / 14%)}}@media print{.service-report,.daily-page{width:210mm;height:297mm;min-height:297mm;margin:0;padding:10mm;box-shadow:none}}table th,table td{font:inherit}.document-a4-page{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact;-webkit-text-size-adjust:100%;text-size-adjust:100%;position:relative;isolation:isolate;width:210mm;max-width:100%;min-width:0;min-height:297mm;padding:10mm;margin:0 auto;background:#fff;color:#172033}.document-a4-page>:not(style):not(.document-watermark-layer){box-sizing:border-box;width:100%;max-width:100%;min-width:0;position:relative;z-index:2}.document-letterhead{position:relative;width:100%;break-inside:avoid;page-break-inside:avoid}.document-letterhead__row{display:grid;grid-template-columns:minmax(0,1fr) 120px minmax(0,1fr);align-items:center;gap:.5rem;width:100%;min-height:120px;direction:rtl}.document-letterhead__cell{min-width:0}.document-letterhead__logo-cell{display:flex;width:120px;height:120px;align-items:center;justify-content:center;padding:0}.document-letterhead__side{display:flex;flex-direction:column;gap:.2rem;font-size:10pt;font-weight:700;line-height:1.4}.document-letterhead__row{font:inherit}.document-letterhead__side{font:inherit}.document-letterhead__side--right{text-align:right}.document-letterhead__side--left{text-align:left}.document-letterhead__side-line{margin:0;overflow-wrap:anywhere}.document-letterhead__logo-cell img{display:block;width:120px;height:120px;margin:0;object-fit:contain}.document-tricolor-stars-divider{display:flex;align-items:center;gap:.38rem;width:100%;min-height:.8rem;margin-top:.2rem;direction:ltr}.document-tricolor-stars-divider__line{height:.25rem;flex:1 1 0;clip-path:polygon(0 42%,100% 0,100% 100%,0 58%)}.document-tricolor-stars-divider__line--black{background:#000}.document-tricolor-stars-divider__line--green{background:#04993d;clip-path:polygon(0 0,100% 42%,100% 58%,0 100%)}.document-tricolor-stars-divider__stars{width:2.7rem;height:.82rem;flex:0 0 2.7rem;fill:#c91111;overflow:visible}.document-watermark-layer{position:absolute;inset:0;z-index:1;pointer-events:none;overflow:hidden}.page-watermark{position:absolute;inset:0;width:210mm;height:297mm;overflow:hidden;pointer-events:none;print-color-adjust:exact;-webkit-print-color-adjust:exact}.page-watermark .watermark-logo{position:absolute;z-index:1;top:50%;left:50%;width:93.75%;height:93.75%;transform:translate(-50%,-50%) scale(var(--document-watermark-scale,1));object-fit:contain;opacity:var(--document-watermark-opacity,.12);filter:none;print-color-adjust:exact;-webkit-print-color-adjust:exact}.page-watermark .watermark-text-pattern{position:absolute;z-index:0;inset:2.4mm 3.2mm 3mm;display:flex;flex-direction:column;align-items:center;justify-content:space-between;gap:0;overflow:hidden;opacity:var(--document-watermark-opacity,.12);print-color-adjust:exact;-webkit-print-color-adjust:exact}.page-watermark .watermark-text-row{display:flex;flex:0 0 auto;width:max-content;gap:6.16mm;white-space:nowrap}.page-watermark .watermark-text-row-offset{transform:translateX(-10.3mm)}.page-watermark .watermark-text-pattern span{display:inline-block;color:#73777d;text-align:center;font-family:ArefRuqaa,serif;font-size:11pt;font-weight:400;transform:scale(var(--document-watermark-scale,1));transform-origin:center;line-height:1;white-space:nowrap}.daily-page{position:relative;isolation:isolate;overflow:hidden;width:210mm;height:297mm;min-height:297mm;margin:0 auto;padding:10mm;background:#fff;break-after:page;page-break-after:always;print-color-adjust:exact;-webkit-print-color-adjust:exact}.daily-page.last-daily-page{break-after:auto;page-break-after:auto}.daily-content{position:relative;z-index:2}.daily-page .document-watermark-layer{position:absolute;inset:0;z-index:1;display:block;opacity:1;overflow:hidden}.daily-date{caption-side:top;display:table-caption;text-align:center;margin:0 0 4mm;padding:3mm;border-bottom:.4mm solid #64748b;font-size:14pt;font-weight:700}.daily-date bdi{direction:ltr;unicode-bidi:isolate;font-size:11pt;margin-inline-start:8mm}@media screen{.service-report,.daily-page{width:210mm;height:297mm;min-height:297mm;max-width:210mm;margin:8mm auto;padding:10mm;box-shadow:0 1px 6px rgb(15 23 42 / 14%)}}@media print{.service-report,.daily-page{width:210mm;height:297mm;min-height:297mm;margin:0;padding:10mm;box-shadow:none}.daily-page .document-watermark-layer{position:fixed;top:0;left:0;width:210mm;height:297mm;overflow:hidden}.daily-page .document-watermark-layer .page-watermark:not(:first-child){display:none}.daily-page .document-watermark-layer .page-watermark:first-child{top:0!important;width:210mm!important;height:297mm!important}}`;
  const safeMonth = input.month.replace(/[^0-9-]/g, "");
  const serialPart = documentNumber ? `-${documentNumber.replace(/[^a-zA-Z0-9-]/g, "-")}` : "-preview";
  return {
    html,
    css,
    filename: `Hadir-roster-${safeMonth}${serialPart}${dailyPages ? "-daily" : ""}.pdf`,
  };
}

export async function downloadDailyRosterPdf(
  input: DailyRosterDocumentContent,
): Promise<void> {
  const built = buildDailyRosterDocument(input);
  const blob = await generateProfessionalReportPdf(built.html, built.css, built.filename, {
    allowMissingCompanyLogo: true,
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = built.filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Keep the object URL alive long enough for slower mobile download managers to consume it.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function openDailyRosterPrintPreview(
  input: DailyRosterDocumentContent,
): Promise<void> {
  const popup = window.open("", "_blank", "width=980,height=1100");
  if (!popup) throw new Error("اسمح بفتح نافذة جديدة لمعاينة الوثيقة وطباعتها.");
  popup.opener = null;
  const built = buildDailyRosterDocument(input);
  popup.document.open();
  const previewHtml = built.html.replace(
    "</head>",
    `<meta name="referrer" content="no-referrer"><style>${built.css}.document-preview-toolbar{position:sticky;top:0;z-index:10;display:flex;justify-content:center;gap:8px;padding:10px;background:#0f172a;color:#fff}.document-preview-toolbar button{border:1px solid #64748b;border-radius:8px;padding:8px 14px;background:#fff;color:#0f172a;font:inherit;cursor:pointer}@media print{.document-preview-toolbar{display:none!important}}</style></head>`,
  );
  popup.document.write(previewHtml);
  popup.document.close();

  // Wait for document assets before exposing print controls. Font loading can
  // remain pending indefinitely on mobile browsers or when a font request is
  // stalled, so use a bounded wait and let the declared CSS fallback fonts render.
  const assetReadiness = Promise.all([
    popup.document.fonts.ready,
    ...Array.from(popup.document.images, (image) =>
      image.decode().catch(() => undefined),
    ),
  ]);
  let readinessTimeout: number | undefined;
  await Promise.race([
    assetReadiness,
    new Promise<void>((resolve) => {
      readinessTimeout = popup.setTimeout(resolve, 10_000);
    }),
  ]);
  if (readinessTimeout !== undefined) popup.clearTimeout(readinessTimeout);

  await new Promise<void>((resolve) => {
    popup.requestAnimationFrame(() => {
      popup.requestAnimationFrame(() => resolve());
    });
  });

  const toolbar = popup.document.createElement("nav");
  toolbar.className = "document-preview-toolbar";
  toolbar.setAttribute("aria-label", "خيارات معاينة الوثيقة");
  const printButton = popup.document.createElement("button");
  printButton.type = "button";
  printButton.textContent = "طباعة / حفظ PDF";
  printButton.addEventListener("click", () => popup.print());
  const closeButton = popup.document.createElement("button");
  closeButton.type = "button";
  closeButton.textContent = "إغلاق المعاينة";
  closeButton.addEventListener("click", () => popup.close());
  toolbar.append(printButton, closeButton);
  popup.document.body.prepend(toolbar);
  popup.focus();
}
