import { getBackendApiUrl } from "@/lib/apiUrl";
const API_URL = getBackendApiUrl();
const ADMIN_TOKEN_KEY = "hadir.api.token.admin";

async function inlineCompanyLogo(html: string): Promise<string> {
  if (typeof window === "undefined" || typeof fetch === "undefined") return html;

  // Inspect only the logo tag's literal attributes. Do not reinterpret report
  // content as HTML in a live or detached document.
  const logoTag = html.match(
    /<img\b(?=[^>]*\balt\s*=\s*(["'])شعار الشركة\1)[^>]*>/i,
  )?.[0];
  if (!logoTag) return html;

  const sourceMatch = logoTag.match(
    /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
  );
  const source = sourceMatch?.[1] ?? sourceMatch?.[2] ?? sourceMatch?.[3] ?? "";
  if (!source || source.startsWith("data:image/")) return html;

  try {
    const logoUrl = new URL(source, window.location.href);
    if (logoUrl.origin !== window.location.origin) return html;

    const response = await fetch(logoUrl.href, {
      credentials: "same-origin",
      cache: "force-cache",
    });
    if (!response.ok) return html;
    const blob = await response.blob();
    if (!blob.size || !blob.type.toLowerCase().startsWith("image/")) return html;

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        typeof reader.result === "string"
          ? resolve(reader.result)
          : reject(new Error("تعذر تجهيز شعار الشركة"));
      reader.onerror = () => reject(new Error("تعذر تجهيز شعار الشركة"));
      reader.readAsDataURL(blob);
    });

    const updatedTag = logoTag.replace(
      /\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i,
      `src="${dataUrl}"`,
    );
    return html.replace(logoTag, updatedTag);
  } catch {
    return html;
  }
}

export async function generateProfessionalReportPdf(
  html: string,
  css: string,
  filename: string,
  options: { allowMissingCompanyLogo?: boolean } = {},
): Promise<Blob> {
  if (typeof window === "undefined")
    throw new Error("تصدير PDF متاح من المتصفح فقط.");
  const token = localStorage.getItem(ADMIN_TOKEN_KEY) || "";
  if (!token)
    throw new Error("انتهت جلسة الإدارة. سجّل الدخول ثم أعد المحاولة.");
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 120000);
  try {
    const pdfHtml = await inlineCompanyLogo(html);
    const response = await fetch(`${API_URL}/api/reports/daily/pdf`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      credentials: "include",
      cache: "no-store",
      body: JSON.stringify({
        html: pdfHtml,
        css,
        filename,
        allowMissingCompanyLogo: options.allowMissingCompanyLogo === true,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as {
        error?: unknown;
        detail?: unknown;
      };
      const errorText =
        typeof data.error === "string"
          ? data.error
          : `فشل إنشاء ملف PDF (${response.status})`;
      const detailText =
        typeof data.detail === "string" && data.detail.trim()
          ? `: ${data.detail.trim()}`
          : "";
      throw new Error(`${errorText}${detailText}`);
    }
    const blob = await response.blob();
    if (!blob.size || (blob.type && !blob.type.toLowerCase().includes("pdf")))
      throw new Error("الخادم أعاد ملف PDF غير صالح.");
    return blob;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError")
      throw new Error("انتهت مهلة تجهيز PDF. أعد المحاولة بعد لحظات.", { cause: error });
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}

export function pdfBlobToFile(blob: Blob, filename: string): File {
  const safeName =
    String(filename || "hadir-daily-report.pdf").trim() ||
    "hadir-daily-report.pdf";
  return new File([blob], safeName, {
    type: "application/pdf",
    lastModified: Date.now(),
  });
}
