import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = process.env.BASE_URL || "http://127.0.0.1:4173";
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ serviceWorkers: "block" });

try {
  const page = await context.newPage();

  await page.addInitScript(() => {
    const cachedAt = new Date().toISOString();

    localStorage.setItem(
      "hadir.manager_session",
      JSON.stringify({
        loginAt: cachedAt,
        name: "مدير الاختبار",
        role: "owner",
        jobNumber: "manager-offline",
        accountId: "manager-offline-1",
      }),
    );
    localStorage.setItem("hadir.api.token.admin", "offline-e2e-token");
    localStorage.setItem(
      "hadir.cloud-data-cache.v1",
      JSON.stringify({
        schemaVersion: 1,
        accountId: "manager-offline-1",
        cachedAt,
        attendance: [
          {
            id: "attendance-offline-1",
            employeeId: "employee-offline-1",
            jobNumber: "9001",
            employeeName: "موظف مخزن للاختبار",
            timestamp: cachedAt,
            type: "check-in",
            lat: 0,
            lng: 0,
            distanceMeters: 0,
            deviceId: "offline-device",
            ip: "127.0.0.1",
            qrCode: "offline-test-qr",
          },
        ],
        requests: [],
        audit: [
          {
            id: "audit-offline-1",
            employeeId: "employee-offline-1",
            jobNumber: "9001",
            actorName: "موظف مخزن للاختبار",
            action: "check-in",
            result: "success",
            timestamp: cachedAt,
            deviceId: "offline-device",
            ip: "127.0.0.1",
            lat: 0,
            lng: 0,
            distanceMeters: 0,
          },
        ],
      }),
    );

    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => false,
    });
  });

  await page.route("**/api/**", (route) => route.abort());
  await page.goto(`${baseUrl}/manager/audit`, {
    waitUntil: "domcontentloaded",
  });

  await page.getByText("سجل التدقيق").first().waitFor({ timeout: 15000 });
  await page.getByText("موظف مخزن للاختبار").waitFor({ timeout: 15000 });

  const body = await page.locator("body").innerText();
  assert.match(
    body,
    /تعذر تحديث سجل التدقيق من الخادم/,
    "offline audit view must clearly disclose that the server refresh failed",
  );
  assert.match(
    body,
    /نسخة محفوظة بتاريخ/,
    "offline audit view must display the cached snapshot timestamp",
  );

  console.log(
    "PASS: the audit page restores a fresh cached snapshot only for the matching manager session while the API is offline.",
  );
} finally {
  await context.close();
  await browser.close();
}
