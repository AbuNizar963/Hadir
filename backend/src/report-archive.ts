import { buildProfessionalAttendanceReport } from "./professional-attendance-report-engine";
import {
  ensureProfessionalAttendanceFacts,
  PROFESSIONAL_FACT_CALCULATION_VERSION,
} from "./professional-attendance-fact-builder";
import {
  DEFAULT_SYSTEM_TIME_ZONE,
  getConfiguredSystemTimeZone,
} from "./system-timezone";
import { strToU8, zipSync } from "fflate";

type Env = {
  DB: D1Database;
  REPORT_ARCHIVES?: R2Bucket;
  APP_TIMEZONE?: string;
};
type ArchiveRow = {
  report_id: string;
  report_type: string;
  period_from: string;
  period_to: string;
  employee_id: string | null;
  generated_at: string;
  generated_by: string;
  generated_by_name: string;
  report_version: string;
  data_snapshot_hash: string;
  status: string;
  file_key: string;
  file_name: string;
  file_size: number;
  mime_type: string;
  file_sha256: string;
  created_at: string;
  locked_at: string | null;
  locked_by: string | null;
  revision: number;
};
const CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const ARCHIVE_VERSION = "1.0";
type ArchiveOptions = {
  materializeFacts?: boolean;
  deferWhenFactsNeedPreparation?: boolean;
};
function localYearMonth(now: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  return {
    year: Number(parts.find((p) => p.type === "year")?.value),
    month: Number(parts.find((p) => p.type === "month")?.value),
  };
}
function previousMonthPeriod(now: Date, timezone: string) {
  const current = localYearMonth(now, timezone);
  const previous = new Date(Date.UTC(current.year, current.month - 2, 1));
  const year = previous.getUTCFullYear(),
    month = previous.getUTCMonth() + 1,
    lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate(),
    mm = String(month).padStart(2, "0");
  return {
    from: `${year}-${mm}-01`,
    to: `${year}-${mm}-${String(lastDay).padStart(2, "0")}`,
    year,
    month,
  };
}
function jsonBytes(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value));
}
async function sha256Hex(value: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", value);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
function minutes(value: unknown) {
  const n = Number(value || 0);
  return `${Math.floor(n / 60)}س ${n % 60}د`;
}
function statusArabic(status: string) {
  const map: Record<string, string> = {
    PRESENT: "حاضر",
    LATE: "حضور متأخر",
    ABSENT: "غائب",
    REST: "يوم راحة مجدول",
    LEAVE: "إجازة معتمدة",
    PERMISSION: "استئذان معتمد",
    ESCAPED: "هارب",
    NOT_STARTED: "لم يحِن موعد الدوام",
    HOLIDAY: "عطلة رسمية",
    INVALID: "خلل في جدول الدوام",
  };
  return map[status] || status;
}

function xmlEscape(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
function columnName(index: number) {
  let n = index + 1,
    result = "";
  while (n > 0) {
    const remainder = (n - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}
function sheetXml(rows: any[][]) {
  const body = rows
    .map(
      (row, r) =>
        `<row r="${r + 1}">${row
          .map((value, c) => {
            const ref = `${columnName(c)}${r + 1}`;
            if (typeof value === "number" && Number.isFinite(value))
              return `<c r="${ref}"><v>${value}</v></c>`;
            return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(value)}</t></is></c>`;
          })
          .join("")}</row>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}
function makeWorkbook(report: any) {
  const summaryRows = [
    ["حاضر · التقرير الشهري المؤرشف"],
    ["الفترة", `${report.from} → ${report.to}`],
    ["وقت الإنشاء", report.generatedAt],
    ["المنطقة الزمنية", report.timezone],
    [],
    ["المؤشر", "القيمة"],
    ["الموظفون", report.summary.employees],
    ["أيام الموظفين", report.summary.employeeDays],
    ["حاضر", report.summary.present],
    ["حضور متأخر", report.summary.late],
    ["غائب", report.summary.absent],
    ["إجازة معتمدة", report.summary.leave],
    ["استئذان معتمد", report.summary.permission],
    ["يوم راحة مجدول", report.summary.rest],
    ["هارب", report.summary.escaped],
    ["لم يحِن موعد الدوام", report.summary.notStarted],
    ["خلل في جدول الدوام", report.summary.invalid],
    ["حضور دون تسجيل انصراف", report.summary.open],
    ["ساعات العمل", minutes(report.summary.workedMinutes)],
    ["ساعات العمل المتوقعة", minutes(report.summary.expectedMinutes)],
    ["فرق العمل", minutes(report.summary.workVarianceMinutes)],
    ["دقائق التأخر", report.summary.lateMinutes],
    ["دقائق الانصراف المبكر", report.summary.earlyLeaveMinutes],
    ["دقائق العمل الإضافي", report.summary.overtimeMinutes],
    ["نسبة الحضور", `${report.summary.attendanceRate}%`],
    ["نسبة الالتزام بالمواعيد", `${report.summary.punctualityRate}%`],
  ];
  const dailyRows = [
    [
      "التاريخ",
      "حاضر",
      "حضور متأخر",
      "غائب",
      "إجازة معتمدة",
      "استئذان معتمد",
      "يوم راحة مجدول",
      "هارب",
      "حضور دون تسجيل انصراف",
      "عمل",
      "متوقع",
      "تأخر",
      "مبكر",
      "إضافي",
    ],
    ...report.analytics.dailySeries.map((r: any) => [
      r.attendanceDay,
      r.present,
      r.late,
      r.absent,
      r.leave,
      r.permission,
      r.rest,
      r.escaped,
      r.open,
      minutes(r.workedMinutes),
      minutes(r.expectedMinutes),
      r.lateMinutes,
      r.earlyLeaveMinutes,
      r.overtimeMinutes,
    ]),
  ];
  const employeeRows = [
    [
      "الموظف",
      "الرقم الوظيفي",
      "الأيام",
      "حاضر",
      "حضور متأخر",
      "غائب",
      "إجازة معتمدة",
      "استئذان معتمد",
      "يوم راحة مجدول",
      "هارب",
      "حضور دون تسجيل انصراف",
      "العمل",
      "المتوقع",
      "التأخر",
      "المبكر",
      "الإضافي",
    ],
    ...report.analytics.employeeSummaries.map((r: any) => [
      r.employeeName,
      r.jobNumber || "",
      r.days,
      r.present,
      r.late,
      r.absent,
      r.leave,
      r.permission,
      r.rest,
      r.escaped,
      r.open,
      minutes(r.workedMinutes),
      minutes(r.expectedMinutes),
      r.lateMinutes,
      r.earlyLeaveMinutes,
      r.overtimeMinutes,
    ]),
  ];
  const detailRows = [
    [
      "التاريخ",
      "الموظف",
      "الرقم",
      "الحالة",
      "المصدر",
      "بداية الدوام",
      "نهاية الدوام",
      "الحضور",
      "الانصراف",
      "العمل",
      "التأخر",
      "المبكر",
      "الإضافي",
      "رمز الاستثناء",
      "جودة البيانات",
      "مصدر الحساب",
    ],
    ...report.rows.map((r: any) => [
      r.attendanceDay,
      r.employeeName,
      r.jobNumber || "",
      statusArabic(r.status),
      r.attendanceSource,
      r.scheduledStart || "",
      r.scheduledEnd || "",
      r.checkInAt || "",
      r.checkOutAt || "",
      minutes(r.workedMinutes),
      r.lateMinutes,
      r.earlyLeaveMinutes,
      r.overtimeMinutes,
      r.exceptionCode || "",
      r.historicalDataQuality,
      r.calculationSource,
    ]),
  ];
  const exceptionRows = [
    [
      "التاريخ",
      "الموظف",
      "الرقم",
      "الاستثناء",
      "الحالة",
      "المصدر",
      "الدقائق",
      "معرّفات الحضور",
      "معرّفات الطلبات",
      "معرّفات التدقيق",
    ],
    ...report.analytics.exceptions.map((r: any) => [
      r.attendanceDay,
      r.employeeName,
      r.jobNumber || "",
      r.code,
      statusArabic(r.status),
      r.attendanceSource,
      r.minutes,
      (r.attendanceEventIds || []).join(", "),
      (r.requestIds || []).join(", "),
      (r.auditIds || []).join(", "),
    ]),
  ];
  const names = ["الملخص", "اليومي", "الموظفون", "التفاصيل", "الاستثناءات"],
    rows = [summaryRows, dailyRows, employeeRows, detailRows, exceptionRows];
  const files: Record<string, Uint8Array> = {};
  files["[Content_Types].xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
  );
  files["_rels/.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  files["xl/workbook.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((name, i) => `<sheet name="${xmlEscape(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
  );
  files["xl/_rels/workbook.xml.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`,
  );
  rows.forEach((value, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(value));
  });
  return zipSync(files, { level: 1 });
}
function archiveKey(period: { year: number; month: number }) {
  const mm = String(period.month).padStart(2, "0");
  return `reports/${period.year}/${mm}/attendance-period-${period.year}-${mm}.xlsx`;
}
function periodDayCount(from: string, to: string) {
  return (
    Math.round(
      (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
        86_400_000,
    ) + 1
  );
}
async function assertArchivePreparation(
  env: Env,
  period: { from: string; to: string },
  timezone: string,
) {
  const prepared = await env.DB.prepare(
    `SELECT COUNT(DISTINCT attendance_day) AS prepared_days
       FROM report_archive_preparation
      WHERE period_from=?
        AND period_to=?
        AND calculation_version=?
        AND timezone=?`,
  )
    .bind(
      period.from,
      period.to,
      PROFESSIONAL_FACT_CALCULATION_VERSION,
      timezone,
    )
    .first<{ prepared_days: number }>();
  const expectedDays = periodDayCount(period.from, period.to);
  const preparedDays = Number(prepared?.prepared_days || 0);
  if (preparedDays !== expectedDays) {
    throw new Error(
      `لم يكتمل تجهيز حقائق أرشيف الفترة ${period.from} حتى ${period.to}. أعد تشغيل تجهيز الأرشيف لإتمام ${expectedDays} يومًا قبل الإقفال.`,
    );
  }
}

async function claimArchive(
  env: Env,
  id: string,
  from: string,
  to: string,
  key: string,
) {
  const now = new Date().toISOString(),
    fileName = key.split("/").pop() || key;
  await env.DB.prepare(
    `INSERT OR IGNORE INTO report_archives (report_id,report_type,period_from,period_to,employee_id,generated_at,generated_by,generated_by_name,report_version,data_snapshot_hash,status,file_key,file_name,file_size,mime_type,file_sha256,created_at,revision) VALUES (?,?,?,?,NULL,?,?,?,?,?,'DRAFT',?,?,0,?,'pending',?,1)`,
  )
    .bind(
      id,
      "attendance_period",
      from,
      to,
      now,
      "system",
      "التلقائي",
      ARCHIVE_VERSION,
      "pending",
      key,
      fileName,
      CONTENT_TYPE,
      now,
    )
    .run();
  // Older deployments used CALCULATED as a reservation state. Normalize that
  // incomplete state so a failed attempt remains visibly retryable rather than
  // pretending that a report was calculated successfully.
  await env.DB.prepare(
    "UPDATE report_archives SET status='DRAFT',locked_at=NULL,locked_by=NULL WHERE report_id=? AND status='CALCULATED'",
  )
    .bind(id)
    .run();
  return await env.DB.prepare(
    "SELECT * FROM report_archives WHERE report_id=? LIMIT 1",
  )
    .bind(id)
    .first<ArchiveRow>();
}

export async function archiveClosedMonth(
  env: Env,
  now = new Date(),
  force = false,
  options: ArchiveOptions = {},
) {
  if (!env.REPORT_ARCHIVES)
    throw new Error("R2 binding REPORT_ARCHIVES غير موجود");
  const timezone = await getConfiguredSystemTimeZone(
      env.DB,
      env.APP_TIMEZONE || DEFAULT_SYSTEM_TIME_ZONE,
    ),
    period = previousMonthPeriod(now, timezone),
    id = `attendance_period_${period.from}`,
    key = archiveKey(period);
  const materializeFacts = options.materializeFacts !== false;
  const existing = await claimArchive(env, id, period.from, period.to, key);
  if (existing?.status === "LOCKED") {
    return {
      ok: true,
      archived: false,
      reason: "already_locked",
      id,
      key,
      period,
    };
  }

  if (existing?.status === "DELETED" && !force) {
    return {
      ok: true,
      archived: false,
      reason: "deleted_by_admin",
      id,
      key,
      period,
    };
  }
  if (!materializeFacts) {
    try {
      await assertArchivePreparation(env, period, timezone);
    } catch (error) {
      if (options.deferWhenFactsNeedPreparation) {
        return {
          ok: true,
          archived: false,
          reason: "awaiting_preparation",
          id,
          key,
          period,
        };
      }
      throw error;
    }
  }
  try {
    // The archive is generated from the same canonical fact layer as live
    // reports. Materialize the closed period first so missed background refreshes
    // cannot leave the archive empty while raw attendance data exists.
    if (materializeFacts)
      await ensureProfessionalAttendanceFacts(env, period.from, period.to, {
        id: "system-archive",
        role: "owner",
      });

    const report = await buildProfessionalAttendanceReport(
      env,
      period.from,
      period.to,
      undefined,
      { id: "system-archive", role: "owner" },
      { rebuildStaleFacts: materializeFacts },
    );
    const snapshotHash = await sha256Hex(
      jsonBytes({
        from: report.from,
        to: report.to,
        rows: report.rows,
        reportVersion: report.reportVersion,
      }),
    );
    const bytes = new Uint8Array(makeWorkbook(report)),
      hash = await sha256Hex(bytes),
      fileName = key.split("/").pop() || key;
    await env.REPORT_ARCHIVES.put(key, bytes, {
      httpMetadata: {
        contentType: CONTENT_TYPE,
        cacheControl: "private, max-age=31536000, immutable",
      },
      customMetadata: {
        reportId: id,
        reportType: "attendance_period",
        periodFrom: period.from,
        periodTo: period.to,
        reportVersion: report.reportVersion,
        archiveVersion: ARCHIVE_VERSION,
        sha256: hash,
        dataSnapshotHash: snapshotHash,
      },
    });
    const head = await env.REPORT_ARCHIVES.head(key);
    if (
      !head ||
      head.size !== bytes.byteLength ||
      head.customMetadata?.sha256 !== hash
    )
      throw new Error("فشل التحقق من ملف الأرشيف في R2");
    const verifiedAt = new Date().toISOString();
    await env.DB.prepare(
      "UPDATE report_archives SET generated_at=?,report_version=?,data_snapshot_hash=?,status='LOCKED',file_key=?,file_name=?,file_size=?,mime_type=?,file_sha256=?,locked_at=?,locked_by='system' WHERE report_id=?",
    )
      .bind(
        report.generatedAt,
        report.reportVersion,
        snapshotHash,
        key,
        fileName,
        bytes.byteLength,
        CONTENT_TYPE,
        hash,
        verifiedAt,
        id,
      )
      .run();
    return {
      ok: true,
      archived: true,
      id,
      key,
      size: bytes.byteLength,
      sha256: hash,
      period,
    };
  } catch (error) {
    // Keep the reservation retryable. Do not delete an existing R2 object or
    // hide the original error; the caller/observability logs still receive it.
    await env.DB.prepare(
      "UPDATE report_archives SET status='DRAFT',locked_at=NULL,locked_by=NULL WHERE report_id=? AND status<>'LOCKED'",
    )
      .bind(id)
      .run()
      .catch(() => undefined);
    throw error;
  }
}
export async function listReportArchives(env: Env, limit = 25) {
  const parsedLimit = Number(limit);
  const safeLimit = Number.isFinite(parsedLimit)
    ? Math.min(100, Math.max(1, Math.floor(parsedLimit)))
    : 25;
  let result = await env.DB.prepare(
    "SELECT report_id,report_type,period_from,period_to,employee_id,generated_at,generated_by,generated_by_name,report_version,data_snapshot_hash,status,file_key,file_name,file_size,mime_type,file_sha256,created_at,locked_at,locked_by,revision FROM report_archives WHERE status='LOCKED' ORDER BY period_from DESC LIMIT ?",
  )
    .bind(safeLimit)
    .all<ArchiveRow>();

  return result.results || [];
}

export async function repairArchiveManifest(env: Env, id: string) {
  const row = await env.DB.prepare(
    "SELECT * FROM report_archives WHERE report_id=? LIMIT 1",
  )
    .bind(id)
    .first<ArchiveRow>();
  if (!row) return { ok: false, reason: "not_found" as const };
  if (row.status === "LOCKED")
    return { ok: true, repaired: false, reason: "already_locked", row };
  if (!env.REPORT_ARCHIVES || !row.file_key)
    return { ok: false, reason: "missing_storage_binding_or_key", row };
  const head = await env.REPORT_ARCHIVES.head(row.file_key);
  const hash = head?.customMetadata?.sha256 || "";
  if (
    !head ||
    !row.file_sha256 ||
    head.size !== Number(row.file_size) ||
    hash !== row.file_sha256
  )
    return {
      ok: false,
      reason: "r2_object_not_verified",
      row: {
        report_id: row.report_id,
        status: row.status,
        file_key: row.file_key,
        file_size: row.file_size,
        file_sha256: row.file_sha256,
      },
      r2: head ? { size: head.size, sha256: hash } : null,
    };
  const lockedAt = new Date().toISOString();
  await env.DB.prepare(
    "UPDATE report_archives SET status='LOCKED',locked_at=?,locked_by='system' WHERE report_id=? AND status<>'LOCKED'",
  )
    .bind(lockedAt, id)
    .run();
  return {
    ok: true,
    repaired: true,
    reportId: id,
    lockedAt,
    fileKey: row.file_key,
    size: head.size,
    sha256: hash,
  };
}
export async function getReportArchive(env: Env, id: string) {
  return await env.DB.prepare(
    "SELECT * FROM report_archives WHERE report_id=? AND status='LOCKED' LIMIT 1",
  )
    .bind(id)
    .first<ArchiveRow>();
}
export async function deleteReportArchive(env: Env, id: string) {
  if (!env.REPORT_ARCHIVES)
    throw new Error("R2 binding REPORT_ARCHIVES غير موجود");
  const archive = await getReportArchive(env, id);
  if (!archive) return { ok: false, reason: "not_found" as const };
  await env.REPORT_ARCHIVES.delete(archive.file_key);
  const remaining = await env.REPORT_ARCHIVES.head(archive.file_key);
  if (remaining) throw new Error("تعذر حذف ملف الأرشيف من R2");
  await env.DB.prepare(
    "UPDATE report_archives SET status='DELETED' WHERE report_id=? AND status='LOCKED'",
  )
    .bind(id)
    .run();
  return { ok: true, deleted: true, reportId: id, fileKey: archive.file_key };
}
