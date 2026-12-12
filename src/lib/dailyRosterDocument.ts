import type { DailyRosterAssignment } from "@/lib/backend";
import { generateProfessionalReportPdf } from "@/lib/professionalPdf";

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
  columns?: Array<"name" | "position" | "phone" | "notes">;
  headerRight?: string;
  headerLeft?: string;
  dailyPages?: boolean;
  recipient?: string;
  signerName?: string;
  signerTitle?: string;
  watermark?: boolean;
  watermarkText?: string;
  watermarkOpacity?: number;
  watermarkScale?: number;
  showLogo?: boolean;
  showWatermarkText?: boolean;
  visiblePositions?: string[];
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
  name: "اسم الموظف",
  position: "الصفة / الاختصاص",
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
  return escapeHtml(value).replace(/\r?\n/g, "<br>");
}

function formatDate(dateKey: string, timezone = "Asia/Damascus"): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  return new Intl.DateTimeFormat("ar-SY-u-ca-gregory-nu-latn", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: timezone,
  }).format(date);
}

function formatIssueDate(value: string | undefined, timezone = "Asia/Damascus"): string {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) return "غير متاح";
  return new Intl.DateTimeFormat("ar-SY-u-ca-gregory-nu-latn", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: timezone,
  }).format(date);
}

function monthLabel(month: string, timezone = "Asia/Damascus"): string {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("ar-SY-u-ca-gregory-nu-latn", {
    year: "numeric",
    month: "long",
    timeZone: timezone,
  }).format(new Date(Date.UTC(year, monthNumber - 1, 15, 12)));
}

function safeLogoUrl(value: unknown): string {
  const url = String(value ?? "").trim();
  if (/^https:\/\//i.test(url) || /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(url)) {
    return url;
  }
  return "";
}

function defaultColumns(columns: RosterTemplate["columns"]): Array<keyof typeof COLUMN_LABELS> {
  const allowed = new Set(Object.keys(COLUMN_LABELS));
  const configured = Array.isArray(columns)
    ? columns.filter((column): column is keyof typeof COLUMN_LABELS => allowed.has(column))
    : [];
  return configured.length ? configured : ["name", "position", "phone", "notes"];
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
  const position = String(row.position || "").trim();
  const specialty = String(row.specialty || "").trim();
  if (position && specialty && position !== specialty) {
    return `الصفة: ${position}\nالاختصاص: ${specialty}`;
  }
  if (position) return position;
  return specialty ? `الاختصاص: ${specialty}` : "—";
}

export function buildDailyRosterDocument(
  input: DailyRosterDocumentContent,
): BuiltDailyRosterDocument {
  const template = input.template || {};
  const branding = input.branding || {};
  const timezone = branding.timezone || "Asia/Damascus";
  const visiblePositions = Array.isArray(template.visiblePositions)
    ? template.visiblePositions.map(String).filter(Boolean)
    : [];
  const sourceRows = visiblePositions.length
    ? input.assignments.filter((row) => visiblePositions.includes(String(row.position || row.specialty || "")))
    : input.assignments;
  const rows = [...sourceRows].sort(
    (left, right) => left.rosterDate.localeCompare(right.rosterDate)
      || String(left.specialty).localeCompare(String(right.specialty), "ar")
      || Number(left.sortOrder || 0) - Number(right.sortOrder || 0)
      || String(left.employeeName || "").localeCompare(String(right.employeeName || ""), "ar"),
  );
  const columns = defaultColumns(template.columns);
  const title = String(template.title || "جدول المناوبات اليومية").trim() || "جدول المناوبات اليومية";
  const brandName = String(branding.brandName || "حاضِر").trim();
  const companyName = String(branding.companyName || "").trim();
  const departmentName = String(branding.departmentName || "").trim();
  const defaultHeader = [companyName, departmentName, brandName].filter(Boolean).join(" · ");
  const headerRight = String(template.headerRight || defaultHeader).trim();
  const headerLeft = String(template.headerLeft || "").trim();
  const logoUrl = safeLogoUrl(branding.brandLogo);
  const documentNumber = String(input.documentNumber || "").trim();
  const dailyPages = input.dailyPages === true || template.dailyPages === true;
  const issueLabel = input.issuedAt
    ? formatIssueDate(input.issuedAt, timezone)
    : "نسخة معاينة — لم تُصدر";
  const pageRows = rows.map((row, index) => {
    const valueFor = (column: keyof typeof COLUMN_LABELS) => {
      if (column === "name") return row.employeeName || "—";
      if (column === "position") return rosterPosition(row);
      if (column === "phone") return row.phone || "—";
      return row.notes || "—";
    };
    return `<tr><td class="row-number">${index + 1}</td><td class="date-cell"><strong>${escapeHtml(formatDate(row.rosterDate, timezone))}</strong><br><span>${escapeHtml(row.rosterDate)}</span></td>${columns.map((column) => `<td>${escapeLines(valueFor(column))}</td>`).join("")}</tr>`;
  }).join("");
  const emptyRow = `<tr><td colspan="${columns.length + 2}" class="empty-row">لا توجد مناوبات مسجلة لهذا النطاق.</td></tr>`;
  const watermarkText = String(template.watermarkText || (dailyPages ? "وزارة الداخلية" : "")).trim();
  const opacity = Math.max(0, Math.min(30, Number(template.watermarkOpacity ?? (dailyPages ? 12 : 5)))) / 100;
  const scale = Math.max(40, Math.min(180, Number(template.watermarkScale ?? 100))) / 100;
  const showLogo = template.showLogo !== false && !!logoUrl;
  const showWatermark = template.watermark !== false && template.showWatermarkText !== false && !!watermarkText;
  const organizationTitle = departmentName || companyName || brandName;
  const scopeLabel = dailyPages ? "جميع الاختصاصات" : input.specialty || "جميع الاختصاصات";
  const referenceBlock = documentNumber
    ? `<p><strong>رقم الوثيقة:</strong> <bdi>${escapeHtml(documentNumber)}</bdi></p>`
    : `<p class="preview-label"><strong>الرقم:</strong> معاينة غير مرقمة</p>`;
  const dailyKeys = dailyPages ? monthDateKeys(input.month) : [];
  const arabicWatermarkRows = Array.from({ length: 33 }, (_, rowIndex) =>
    `<div class="watermark-row${rowIndex % 2 ? " shifted" : ""}">${Array.from({ length: 13 }, () => `<span>${escapeHtml(watermarkText)}</span>`).join("")}</div>`,
  ).join("");
  const dailyMarkup = dailyPages ? dailyKeys.map((dateKey, pageIndex) => {
    const dayRows = rows.filter((row) => row.rosterDate === dateKey).sort(
      (left, right) => String(left.specialty || "").localeCompare(String(right.specialty || ""), "ar")
        || Number(left.sortOrder || 0) - Number(right.sortOrder || 0)
        || String(left.employeeName || "").localeCompare(String(right.employeeName || ""), "ar"),
    );
    const dailyRows = dayRows.map((row, index) => {
      const valueFor = (column: keyof typeof COLUMN_LABELS) => {
        if (column === "name") return row.employeeName || "—";
        if (column === "position") return rosterPosition(row);
        if (column === "phone") return row.phone || "—";
        return row.notes || "—";
      };
      return `<tr><td class="row-number">${index + 1}</td>${columns.map((column) => `<td>${escapeLines(valueFor(column))}</td>`).join("")}</tr>`;
    }).join("");
    const dailyEmpty = `<tr><td colspan="${columns.length + 1}" class="empty-row">لا توجد مناوبات مسجلة لهذا اليوم.</td></tr>`;
    const watermark = showWatermark || showLogo
      ? `<div class="watermark daily-watermark" aria-hidden="true">${showWatermark ? `<div class="watermark-grid">${arabicWatermarkRows}</div>` : ""}${showLogo ? `<img class="watermark-logo" src="${escapeHtml(logoUrl)}" alt="">` : ""}</div>`
      : "";
    const recipientBlock = String(template.recipient || "").trim()
      ? `<p class="recipient-line"><strong>إلى:</strong> ${escapeLines(String(template.recipient).trim())}</p>`
      : "";
    const signerName = String(template.signerName || "").trim();
    const signerTitle = String(template.signerTitle || "").trim();
    const signatureLabel = signerName
      ? `<span class="signer-proposal-label">اسم الموقّع المقترح (إعداد قالب، لا هوية معتمدة مسجلة في Hadir)</span><br>${escapeHtml(signerName)}${signerTitle ? `<br><span>الصفة المقترحة: ${escapeHtml(signerTitle)}</span>` : ""}`
      : `${signerTitle ? `<span class="signer-title">الصفة المقترحة: ${escapeHtml(signerTitle)}</span><br>` : ""}<span class="signer-proposal-label">لا يسجل Hadir هوية موقّع معتمد.</span><br>التوقيع والختم`;
    return `<section class="service-report daily-page${pageIndex === dailyKeys.length - 1 ? " last-daily-page" : ""}" dir="rtl">${watermark}<div class="daily-content"><header class="letterhead"><div class="letterhead-row"><div class="header-side header-right">${escapeLines(headerRight) || "&nbsp;"}</div>${showLogo ? `<img class="header-logo" src="${escapeHtml(logoUrl)}" alt="شعار الشركة">` : `<div class="header-logo-placeholder" aria-hidden="true"></div>`}<div class="header-side header-left" dir="ltr">${escapeLines(headerLeft) || "&nbsp;"}</div></div><div class="tricolor-divider" aria-hidden="true"><span class="line-black"></span><svg viewBox="0 0 58 18"><path d="M8.5 1.2 10.4 6l5.8.4-4.4 3.7 1.4 5.6-4.7-3-4.7 3 1.4-5.6L.8 6.4 6.6 6l1.9-4.8Z"/><path d="M29 1.2 30.9 6l5.8.4-4.4 3.7 1.4 5.6-4.7-3-4.7 3 1.4-5.6-4.4-3.7 5.8-.4L29 1.2Z"/><path d="M49.5 1.2 51.4 6l5.8.4-4.4 3.7 1.4 5.6-4.7-3-4.7 3 5.8-.4 1.9-4.8Z"/></svg><span class="line-green"></span></div><div class="document-meta">${referenceBlock}<p><strong>تاريخ الإصدار:</strong> ${escapeHtml(issueLabel)}</p></div>${recipientBlock}<h1>${escapeHtml(title)}</h1><p class="scope-line">${escapeHtml(organizationTitle)}${organizationTitle ? " · " : ""}${escapeHtml(scopeLabel)}</p></header><div class="daily-date"><strong>${escapeHtml(formatDate(dateKey, timezone))}</strong><bdi>${escapeHtml(dateKey)}</bdi></div><section class="table-wrap"><table><thead><tr><th class="row-number">م</th>${columns.map((column) => `<th>${escapeHtml(COLUMN_LABELS[column])}</th>`).join("")}</tr></thead><tbody>${dailyRows || dailyEmpty}</tbody></table></section><section class="document-notes"><p>وقت بداية المناوبة ووقت نهايتها غير محفوظين في سجل التكليفات اليومي في Hadir.</p><p class="approval-note">لا يوجد اعتماد مسجل لهذه الوثيقة في Hadir.</p></section><footer class="signature-area"><div class="signature-label">${signatureLabel}</div><div class="signature-line"></div></footer></div></section>`;
  }).join("") : "";
  const html = dailyPages
    ? `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · ${escapeHtml(input.month)}</title></head><body><main class="daily-document" dir="rtl">${dailyMarkup}</main></body></html>`
    : `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · ${escapeHtml(input.month)}</title></head><body><main class="service-report" dir="rtl"><div class="watermark" aria-hidden="true">${showLogo ? `<img src="${escapeHtml(logoUrl)}" alt="">` : ""}${showWatermark ? `<span>${escapeHtml(watermarkText)}</span>` : ""}</div><header class="letterhead"><div class="letterhead-row"><div class="header-side header-right">${escapeLines(headerRight) || "&nbsp;"}</div>${showLogo ? `<img class="header-logo" src="${escapeHtml(logoUrl)}" alt="شعار الشركة">` : `<div class="header-logo-placeholder" aria-hidden="true"></div>`}<div class="header-side header-left" dir="ltr">${escapeLines(headerLeft) || "&nbsp;"}</div></div><div class="tricolor-divider" aria-hidden="true"><span class="line-black"></span><svg viewBox="0 0 58 18"><path d="M8.5 1.2 10.4 6l5.8.4-4.4 3.7 1.4 5.6-4.7-3-4.7 3 1.4-5.6L.8 6.4 6.6 6l1.9-4.8Z"/><path d="M29 1.2 30.9 6l5.8.4-4.4 3.7 1.4 5.6-4.7-3-4.7 3-4.7 3 1.4-5.6-4.4-3.7 5.8-.4L29 1.2Z"/><path d="M49.5 1.2 51.4 6l5.8.4-4.4 3.7 1.4 5.6-4.7-3-4.7 3 5.8-.4 1.9-4.8Z"/></svg><span class="line-green"></span></div><div class="document-meta">${referenceBlock}<p><strong>تاريخ الإصدار:</strong> ${escapeHtml(issueLabel)}</p><p><strong>فترة المناوبات:</strong> ${escapeHtml(monthLabel(input.month, timezone))}</p></div><h1>${escapeHtml(title)}</h1><p class="scope-line">${escapeHtml(organizationTitle)}${organizationTitle ? " · " : ""}${escapeHtml(scopeLabel)}</p></header><section class="table-wrap"><table><thead><tr><th class="row-number">م</th><th>اليوم والتاريخ</th>${columns.map((column) => `<th>${escapeHtml(COLUMN_LABELS[column])}</th>`).join("")}</tr></thead><tbody>${pageRows || emptyRow}</tbody></table></section><section class="document-notes"><p>وقت بداية ونهاية المناوبة غير محفوظين في سجل التكليفات اليومي في Hadir.</p>${documentNumber ? `<p class="approval-note">إصدار هذه الوثيقة لا يعني اعتمادها؛ لا يسجل Hadir إجراء اعتماد أو موقّعاً لهذه الوثيقة.</p>` : `<p class="approval-note">هذه معاينة غير صادرة، ولا تمثل اعتماداً إدارياً.</p>`}</section><footer class="signature-area"><div class="signature-label">التوقيع والختم</div><div class="signature-line"></div></footer></main></body></html>`;
  const css = `@font-face{font-family:Amiri;src:url('${typeof window !== "undefined" ? window.location.origin : ""}/fonts/amiri-regular.ttf') format('truetype');font-weight:400;font-display:swap}@font-face{font-family:Amiri;src:url('${typeof window !== "undefined" ? window.location.origin : ""}/fonts/amiri-bold.ttf') format('truetype');font-weight:700;font-display:swap}@font-face{font-family:ArefRuqaa;src:url('${typeof window !== "undefined" ? window.location.origin : ""}/fonts/ArefRuqaa-Regular.ttf') format('truetype');font-weight:400;font-display:swap}@page{size:A4 portrait;margin:12mm}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#eef2f7;color:#111827;font-family:Amiri,serif;font-size:11pt;line-height:1.6}.service-report{position:relative;isolation:isolate;overflow:hidden;width:100%;min-height:273mm;margin:0 auto;padding:0;background:#fff;color:#111827}.watermark{position:fixed;inset:0;z-index:-1;display:flex;align-items:center;justify-content:center;overflow:hidden;pointer-events:none;opacity:${opacity};print-color-adjust:exact;-webkit-print-color-adjust:exact}.watermark img{position:absolute;width:80%;height:80%;object-fit:contain;opacity:.35;transform:scale(${scale});filter:grayscale(1)}.watermark span{font-size:32pt;font-weight:700;white-space:nowrap;transform:rotate(-28deg) scale(${scale});color:#64748b;opacity:.22}.letterhead,.table-wrap,.document-notes,.signature-area{position:relative;z-index:1}.letterhead{break-inside:avoid;page-break-inside:avoid}.letterhead-row{display:grid;grid-template-columns:minmax(0,1fr) 26mm minmax(0,1fr);align-items:center;gap:4mm;min-height:26mm;font-size:10.5pt;font-weight:700;line-height:1.55}.header-side{white-space:pre-wrap;overflow-wrap:anywhere}.header-right{text-align:right;direction:rtl}.header-left{text-align:left;direction:ltr}.header-logo,.header-logo-placeholder{width:26mm;height:26mm;object-fit:contain;margin:auto}.tricolor-divider{display:flex;align-items:center;gap:3mm;margin:2mm 0 3mm;direction:ltr}.tricolor-divider span{height:1mm;flex:1}.line-black{background:#111827}.line-green{background:#16824a}.tricolor-divider svg{width:16mm;height:5mm;flex:0 0 16mm;fill:#c91111}.document-meta{display:flex;flex-wrap:wrap;justify-content:space-between;gap:1mm 8mm;font-size:10pt;font-weight:700;direction:rtl}.document-meta p{margin:0}.document-meta bdi{direction:ltr;unicode-bidi:isolate}.preview-label{color:#92400e}h1{text-align:center;font-size:17pt;line-height:1.35;margin:5mm 0 1mm;overflow-wrap:anywhere}.scope-line{text-align:center;margin:0 0 5mm;font-size:11pt;font-weight:700;overflow-wrap:anywhere}.table-wrap{width:100%;overflow:visible}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:10.5pt}thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}th,td{border:0.3mm solid #334155;padding:2.5mm 2mm;text-align:center;vertical-align:middle;overflow-wrap:anywhere;word-break:normal}th{background:#e8eef5;font-weight:700;print-color-adjust:exact;-webkit-print-color-adjust:exact}.row-number{width:9mm}.date-cell{width:37mm;font-size:9pt}.date-cell span{font-size:8.5pt;direction:ltr;unicode-bidi:isolate;display:inline-block;color:#475569}.empty-row{padding:10mm 3mm;color:#475569}.document-notes{margin-top:5mm;padding-top:2mm;border-top:0.25mm solid #cbd5e1;font-size:9pt;color:#334155;break-inside:avoid;page-break-inside:avoid}.document-notes p{margin:1mm 0}.approval-note{font-weight:700}.signature-area{width:56mm;margin:14mm 0 0 auto;text-align:center;break-inside:avoid;page-break-inside:avoid}.signature-label{font-size:10pt;font-weight:700}.signature-line{height:16mm;border-bottom:0.3mm solid #334155}@media screen{.service-report{max-width:186mm;min-height:273mm;margin:8mm auto;padding:12mm;box-shadow:0 8px 28px rgba(15,23,42,.12)}body{padding:1px 0 20px}}@media print{html,body{background:#fff}.service-report{width:auto;min-height:0;margin:0;padding:0;box-shadow:none}.watermark{position:fixed}}${dailyPages ? `.daily-document{width:100%}.daily-page{position:relative;isolation:isolate;overflow:hidden;width:100%;height:273mm;min-height:273mm;margin:0 auto;padding:0;background:#fff;break-after:page;page-break-after:always}.daily-page.last-daily-page{break-after:auto;page-break-after:auto}.daily-content{position:relative;z-index:1}.daily-page .watermark.daily-watermark{position:absolute;inset:0;z-index:0;display:block;opacity:${opacity};overflow:hidden}.watermark-grid{position:absolute;inset:0;display:grid;grid-template-rows:repeat(33,minmax(0,1fr));align-items:center;justify-items:stretch;overflow:hidden}.watermark-row{display:grid;grid-template-columns:repeat(13,minmax(0,1fr));align-items:center;justify-items:center;white-space:nowrap}.watermark-row.shifted{transform:translateX(3mm)}.watermark-row span{display:block;color:#73777d;font-family:ArefRuqaa,serif;font-size:7pt;font-weight:400;line-height:1;opacity:1;transform:scale(${scale});white-space:nowrap}.daily-page .watermark-logo{position:absolute;top:50%;left:50%;width:45%;height:45%;object-fit:contain;opacity:1;transform:translate(-50%,-50%) scale(${scale});filter:grayscale(1)}.daily-page .letterhead,.daily-page .table-wrap,.daily-page .document-notes,.daily-page .signature-area{z-index:1}.daily-date{display:flex;align-items:center;justify-content:center;gap:8mm;margin:0 0 4mm;padding:3mm;border-bottom:.4mm solid #64748b;font-size:14pt;font-weight:700;text-align:center}.daily-date bdi{direction:ltr;unicode-bidi:isolate;font-size:11pt}.daily-page table{font-size:10.5pt}.daily-page .recipient-line{margin:2mm 0;text-align:right;font-weight:700}.daily-page .signature-area{margin-top:12mm}.signature-label span{font-size:9pt;font-weight:400}@media screen{.daily-page{max-width:186mm;margin:8mm auto;padding:12mm;box-shadow:0 8px 28px rgba(15,23,42,.12)}.daily-content{min-height:249mm}}@media print{.daily-page{width:auto;height:273mm;min-height:273mm;margin:0;padding:0;box-shadow:none}.daily-content{min-height:0}}` : ""}`;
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
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function openDailyRosterPrintPreview(
  input: DailyRosterDocumentContent,
): Promise<void> {
  const popup = window.open("", "_blank", "width=980,height=1100");
  if (!popup) throw new Error("اسمح بفتح نافذة جديدة لمعاينة الوثيقة وطباعتها.");
  const built = buildDailyRosterDocument(input);
  popup.document.open();
  popup.document.write(`${built.html.replace("</head>", `<style>${built.css}.document-preview-toolbar{position:sticky;top:0;z-index:10;display:flex;justify-content:center;gap:8px;padding:10px;background:#0f172a;color:#fff}.document-preview-toolbar button{border:1px solid #64748b;border-radius:8px;padding:8px 14px;background:#fff;color:#0f172a;font:inherit;cursor:pointer}@media print{.document-preview-toolbar{display:none!important}}</style></head>`)}`);
  popup.document.close();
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
