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
    rosterCounts: {
      ...Object.fromEntries(
        employees.map(({ status }) => [status, employees.filter((row) => row.status === status).length]),
      ),
      REST: 1,
    },
    employees,
    restEmployees: employees.filter((row) => row.status === "REST"),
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
  الهاربون: 1,
};

let centerCalls = 0;
  const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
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
        if (localStorage.getItem("e2e.failAttendanceCenter") === "true") {
          return Promise.resolve(
            new Response(JSON.stringify({ error: "تعذر تحميل بيانات الاختبار" }), {
              status: 503,
              headers: { "content-type": "application/json" },
            }),
          );
        }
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

  // The manager dashboard may keep background requests or realtime activity
  // open. Wait for document readiness, then assert the actual UI is rendered.
  await page.goto(`${baseUrl}/manager`, { waitUntil: "domcontentloaded" });
  await page.getByText("حالة الموظفين الحالية").waitFor({
    state: "visible",
    timeout: 15000,
  });

  // SessionWelcome intentionally covers the manager page briefly after login.
  // Wait for that real UI transition before interacting with dashboard controls.
  const welcomeMessage = page.getByText("HADIR · LOGIN SUCCESS");
  await welcomeMessage.waitFor({ state: "visible", timeout: 5000 });
  await welcomeMessage.waitFor({ state: "hidden", timeout: 10000 });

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

  const statusFilter = page.getByRole("combobox", {
    name: "تصفية الموظفين حسب الحالة",
  });
  if ((await statusFilter.innerText()).trim() !== "الكل") {
    throw new Error("قائمة الحالة لا تعرض الخيار الافتراضي.");
  }
  await statusFilter.click();
  await page.getByRole("option", { name: "الحضور المتأخر" }).click();
  if ((await statusFilter.innerText()).trim() !== "الحضور المتأخر") {
    throw new Error("قائمة الحالة لا تعرض الخيار المحدد.");
  }
  const filteredNames = await page
    .locator("span[title]")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("title")));
  if (filteredNames.length !== 1 || filteredNames[0] !== "متأخر الموظف") {
    throw new Error(`تصفية الحالة المحددة غير صحيحة: ${filteredNames.join(", ")}`);
  }

  const centerFetchCalls = await page.evaluate(() => window.__attendanceCenterCalls || 0);
  if (centerCalls + centerFetchCalls < 1) throw new Error("لم تستدعِ اللوحة واجهة attendance-center");

  await page.evaluate(() => localStorage.setItem("e2e.failAttendanceCenter", "true"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByText("تعذر تحميل بيانات الحضور").waitFor();
  if (await page.getByText("لا توجد نتائج مطابقة.").count()) {
    throw new Error("عرضت اللوحة حالة النتائج الفارغة بعد فشل التحميل.");
  }

  await page.evaluate(() => localStorage.removeItem("e2e.failAttendanceCenter"));
  await page.getByRole("button", { name: "إعادة المحاولة" }).click();
  await page.locator('span[title="حاضر الموظف"]').waitFor();

  console.log("PASS: dashboard counts, failed-load state, and retry behavior are correct.");
} finally {
  await browser.close();
}
