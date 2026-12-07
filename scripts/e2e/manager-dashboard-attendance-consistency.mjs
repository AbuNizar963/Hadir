import { chromium } from "playwright";

const baseUrl = process.env.BASE_URL || "http://127.0.0.1:4173";
const day = "2026-12-07";

const employees = [
  ["present", "حاضر الموظف", "PRESENT"],
  ["late", "متأخر الموظف", "LATE"],
  ["absent", "غائب الموظف", "ABSENT"],
  ["rest", "مستريح الموظف", "REST"],
  ["leave", "إجازة الموظف", "LEAVE"],
  ["permission", "مستأذن الموظف", "PERMISSION"],
  ["escaped", "هارب الموظف", "ESCAPED"],
].map(([id, name, status], index) => ({
  attendanceDay: day,
  employeeId: id,
  employeeName: name,
  jobNumber: String(1000 + index),
  status,
  statusLabel: status,
  scheduleType: "ADMIN",
  checkInAt: status === "PRESENT" || status === "LATE" ? `${day}T05:00:00.000Z` : null,
  checkOutAt: status === "PRESENT" ? `${day}T13:00:00.000Z` : null,
  scheduledStart: `${day}T05:00:00.000Z`,
  scheduledEnd: `${day}T13:00:00.000Z`,
}));

const centerResponse = {
  ok: true,
  centerVersion: "e2e",
  timezone: "Asia/Damascus",
  date: day,
  from: day,
  to: day,
  attendance: {
    attendanceDay: day,
    timezone: "Asia/Damascus",
    computedAt: `${day}T10:00:00.000Z`,
    total: employees.length,
    counts: Object.fromEntries(
      employees.map(({ status }) => [status, employees.filter((row) => row.status === status).length]),
    ),
    employees,
  },
  report: {
    rows: employees.filter((row) => row.status !== "REST"),
    dataQuality: { complete: true, byStatus: {} },
  },
  integrity: {
    readOnly: true,
    noRawAttendanceMutation: true,
    attendanceSource: "attendance-engine",
    historicalReportSource: "attendance_reporting_facts",
  },
};

function countFromCard(text, label) {
  const match = text.match(new RegExp(`${label}[\\s\\S]*?(\\d+)`));
  if (!match) throw new Error(`لم يتم العثور على رقم البطاقة: ${label}\n${text}`);
  return Number(match[1]);
}

const expected = {
  "موظفو تقرير اليوم": 6,
  الحضور: 1,
  الغياب: 1,
  المتأخرون: 1,
  "الراحة خارج التقرير": 1,
  "لم يبدأ": 0,
  الإجازات: 1,
  الاستئذان: 1,
  الهروب: 1,
};

let centerCalls = 0;
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  page.on("console", (message) => console.log(`BROWSER ${message.type()}: ${message.text()}`));
  page.on("pageerror", (error) => console.log(`BROWSER pageerror: ${error.stack || error.message}`));
  page.on("request", (request) => {
    if (request.url().includes("/api/me")) console.log(`E2E /api/me request: ${request.url()}`);
  });
  page.on("response", async (response) => {
    if (!response.url().includes("/api/me")) return;
    console.log(`E2E /api/me response: ${response.status()} ${await response.text()}`);
  });
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/manager/attendance-center") {
      centerCalls += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(centerResponse),
      });
      return;
    }
    if (url.pathname === "/api/me") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ user: { id: "e2e-owner", name: "اختبار", role: "owner", username: "e2e" } }),
      });
      return;
    }
    if (url.pathname === "/api/audit" || url.pathname === "/api/requests") {
      await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });

  await page.addInitScript((mockCenterResponse) => {
    window.__attendanceCenterCalls = 0;
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const requestUrl = typeof input === "string" ? input : input.url;
      const requestPath = new URL(requestUrl, window.location.href).pathname;
      if (requestPath === "/api/me") {
        return Promise.resolve(
          new Response(
            JSON.stringify({ user: { id: "e2e-owner", name: "اختبار", role: "owner", username: "e2e" } }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (requestPath === "/api/manager/attendance-center") {
        window.__attendanceCenterCalls += 1;
        return Promise.resolve(
          new Response(JSON.stringify(mockCenterResponse), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      return originalFetch(input, init);
    };
    localStorage.setItem(
      "hadir.manager_session",
      JSON.stringify({ loginAt: new Date().toISOString(), name: "اختبار", role: "owner", jobNumber: "e2e", accountId: "e2e-owner" }),
    );
    localStorage.setItem("hadir.api.token.admin", "e2e-token");
  }, centerResponse);

  await page.goto(`${baseUrl}/manager`, { waitUntil: "networkidle" });
  console.log(`E2E URL after navigation: ${page.url()}`);
  console.log(`E2E sessions: ${await page.evaluate(() => JSON.stringify({ manager: localStorage.getItem("hadir.manager_session"), employee: localStorage.getItem("hadir.session"), adminToken: localStorage.getItem("hadir.api.token.admin") }))}`);
  console.log(`E2E body text: ${(await page.locator("body").innerText()).slice(0, 1000)}`);
  await page.getByText("حالة الموظفين الحالية").waitFor();

  const cards = page.locator("button").filter({ hasText: "عرض القائمة" });
  const cardTexts = await cards.allTextContents();
  if (cardTexts.length !== Object.keys(expected).length) {
    throw new Error(`عدد بطاقات الحالة غير متوقع: ${cardTexts.length}`);
  }

  for (const [label, expectedValue] of Object.entries(expected)) {
    const card = cards.filter({ hasText: label }).first();
    await card.waitFor();
    const text = await card.innerText();
    const actual = countFromCard(text, label);
    if (actual !== expectedValue) {
      throw new Error(`تعارض ${label}: المتوقع ${expectedValue}، الفعلي ${actual}`);
    }
  }

  const shownNames = await page.locator("span[title]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("title")));
  const expectedReportNames = employees.filter((row) => row.status !== "REST").map((row) => row.employeeName);
  for (const name of expectedReportNames) {
    if (!shownNames.includes(name)) throw new Error(`الموظف غير ظاهر في التقرير المركزي: ${name}`);
  }

  const centerFetchCalls = await page.evaluate(() => window.__attendanceCenterCalls || 0);
  if (centerCalls + centerFetchCalls < 1) throw new Error("لم تستدعِ اللوحة واجهة attendance-center");

  console.log("PASS: manager dashboard cards match central attendance-engine classifications.");
} finally {
  await browser.close();
}
