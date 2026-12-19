import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = process.env.BASE_URL || "http://127.0.0.1:4173";
const browser = await chromium.launch({ headless: true });

try {
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  // The preview test exercises the document module, not application routing or
  // authentication. Keep the harness document stable so app redirects cannot
  // destroy its execution context while Vite transforms the imported module.
  await page.route("**/*", async (route) => {
    if (route.request().isNavigationRequest()) {
      await route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: "<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\"></head><body></body></html>",
      });
      return;
    }
    await route.continue();
  });
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });

  await page.evaluate(async () => {
    const { openDailyRosterPrintPreview } = await import("/src/lib/dailyRosterDocument.ts");
    window.__openDailyRosterPrintPreview = openDailyRosterPrintPreview;

    const button = document.createElement("button");
    button.id = "run-daily-roster-preview";
    button.textContent = "اختبار معاينة المناوبين";
    button.style.position = "fixed";
    button.style.zIndex = "99999";
    button.style.top = "8px";
    button.style.left = "8px";
    document.body.append(button);

    button.addEventListener("click", () => {
      const nativeOpen = window.open.bind(window);
      window.open = (...args) => {
        const popup = nativeOpen(...args);
        if (popup) {
          popup.print = () => {
            popup.__dailyRosterPrintInvoked = true;
          };
        }
        return popup;
      };

      void window.__openDailyRosterPrintPreview({
        month: "2026-12",
        specialty: "اختبار شامل",
        dailyPages: true,
        documentNumber: "HADIR-E2E-PRINT-001",
        issuedAt: "2026-12-01T08:00:00.000Z",
        specialtyOrder: ["ضابط مناوب", "برقيات"],
        assignments: [{
          id: "preview-row-1",
          rosterDate: "2026-12-01",
          specialty: "ضابط مناوب",
          employeeId: "preview-employee-1",
          employeeName: "موظف اختبار المعاينة",
          position: "ضابط مناوب",
          jobRole: "مقدم",
          phone: "0999999999",
          notes: "ملاحظة اختبار يجب أن تبقى ظاهرة",
          sortOrder: 0,
        }],
        template: {
          dailyPages: true,
          watermark: true,
          watermarkText: "علامة أمنية للاختبار",
          watermarkOpacity: 12,
          watermarkScale: 100,
          showWatermarkText: true,
          showLogo: false,
        },
        branding: {
          brandName: "Hadir",
          timezone: "Asia/Damascus",
        },
      }).catch((error) => {
        window.__dailyRosterPreviewError = String(error?.stack || error);
      });
    });
  });

  // The production function deliberately clears popup.opener for isolation,
  // so observe the new page at BrowserContext level rather than the opener event.
  const popupPromise = context.waitForEvent("page", { timeout: 15000 });
  await page.locator("#run-daily-roster-preview").click();
  const popup = await popupPromise;
  const popupErrors = [];
  popup.on("pageerror", (error) => popupErrors.push(error.message));
  popup.on("console", (message) => {
    if (message.type() === "error") popupErrors.push(message.text());
  });

  const previewReady = popup.locator(".document-preview-toolbar").waitFor({
    state: "visible",
    timeout: 15000,
  });
  const previewFailed = page.waitForFunction(
    () => Boolean(window.__dailyRosterPreviewError),
    { timeout: 15000 },
  ).then(async () => {
    throw new Error(`Daily roster preview function failed: ${await page.evaluate(() => window.__dailyRosterPreviewError)}`);
  });
  try {
    await Promise.race([previewReady, previewFailed]);
  } catch (error) {
    const diagnostics = await popup.evaluate(() => ({
      readyState: document.readyState,
      fontStatus: document.fonts?.status ?? "unavailable",
      imageCount: document.images.length,
      images: Array.from(document.images, (image) => ({
        src: image.currentSrc || image.src,
        complete: image.complete,
        naturalWidth: image.naturalWidth,
      })),
      pageCount: document.querySelectorAll(".document-a4-page").length,
      watermarkCount: document.querySelectorAll(".watermark-text-row span").length,
    }));
    throw new Error(`Daily roster preview did not become ready: ${error.message}. Diagnostics: ${JSON.stringify(diagnostics)}`);
  }

  const result = await popup.evaluate(() => {
    const pages = document.querySelectorAll(".document-a4-page");
    const watermarkLayers = document.querySelectorAll(".document-watermark-layer");
    const watermarkText = document.querySelectorAll(".watermark-text-row span");
    const bodyText = document.body.innerText;
    const toolbar = document.querySelector(".document-preview-toolbar");
    const printButton = [...(toolbar?.querySelectorAll("button") || [])]
      .find((button) => button.textContent?.includes("طباعة"));
    return {
      pageCount: pages.length,
      watermarkLayerCount: watermarkLayers.length,
      watermarkTextCount: watermarkText.length,
      hasSecurityMark: bodyText.includes("علامة أمنية للاختبار"),
      hasEmployee: bodyText.includes("موظف اختبار المعاينة"),
      hasNotes: bodyText.includes("ملاحظة اختبار يجب أن تبقى ظاهرة"),
      hasNotesColumn: bodyText.includes("ملاحظات"),
      toolbarVisible: Boolean(toolbar && getComputedStyle(toolbar).display !== "none"),
      printButtonExists: Boolean(printButton),
    };
  });

  assert.equal(result.pageCount, 31, "يجب إنشاء صفحة A4 لكل يوم من الشهر");
  assert.equal(result.watermarkLayerCount, 31, "يجب بقاء طبقة العلامة المائية في كل صفحة");
  assert.equal(result.watermarkTextCount, 31 * 33 * 13, "يجب بقاء كثافة نص العلامة المائية دون تغيير");
  assert.equal(result.hasSecurityMark, true, "يجب بقاء نص العلامة الأمنية");
  assert.equal(result.hasEmployee, true, "يجب بقاء اسم الموظف في المعاينة");
  assert.equal(result.hasNotes, true, "يجب بقاء ملاحظة الموظف");
  assert.equal(result.hasNotesColumn, true, "يجب بقاء عمود الملاحظات");
  assert.equal(result.toolbarVisible, true, "يجب ألا تظهر أدوات الطباعة قبل اكتمال المعاينة");
  assert.equal(result.printButtonExists, true, "يجب إتاحة زر الطباعة بعد الجاهزية");

  await popup.getByRole("button", { name: "طباعة / حفظ PDF" }).click();
  assert.equal(
    await popup.evaluate(() => window.__dailyRosterPrintInvoked === true),
    true,
    "يجب أن يستدعي زر الطباعة نافذة الطباعة",
  );

  assert.deepEqual(pageErrors, [], "يجب ألا تحدث أخطاء JavaScript في صفحة الاختبار");
  assert.deepEqual(popupErrors, [], "يجب ألا تحدث أخطاء JavaScript أو تحميل في نافذة المعاينة");
  console.log("PASS: daily roster preview readiness, all 31 pages, watermark, security text, notes, and print action.");
} finally {
  await browser.close();
}
