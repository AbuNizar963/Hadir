import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = process.env.BASE_URL || "http://127.0.0.1:4173";
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ serviceWorkers: "block" });
const requests = [];

try {
  const page = await context.newPage();
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method().toUpperCase();
    requests.push({ path: url.pathname, method });

    if (url.pathname === "/api/auth/login" && method === "POST") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          token: "e2e-manager-token",
          kind: "admin",
          user: {
            id: "e2e-manager",
            name: "مدير الاختبار",
            username: "manager-e2e",
            role: "owner",
          },
        }),
      });
      return;
    }

    if (url.pathname === "/api/employees" && method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: "employee-1",
            name: "موظف الاختبار",
            jobNumber: "1001",
            role: "staff",
            avatar: null,
          },
        ]),
      });
      return;
    }

    if (url.pathname === "/api/manager/workforce-controls" && method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "[]",
      });
      return;
    }

    if (url.pathname === "/api/me" && method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user: {
            id: "e2e-manager",
            name: "مدير الاختبار",
            username: "manager-e2e",
            role: "owner",
          },
        }),
      });
      return;
    }

    if (
      url.pathname === "/api/audit" ||
      url.pathname === "/api/requests"
    ) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "[]",
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: "[]",
    });
  });

  await page.goto(`${baseUrl}/manager/login`, { waitUntil: "domcontentloaded" });
  const loginForm = page.locator("form").first();
  const passwordInput = loginForm.locator("#manager-password");
  const usernameInput = loginForm.locator("#manager-username");
  await passwordInput.click();
  await passwordInput.pressSequentially("e2e-only-password", { delay: 35 });
  await page.waitForTimeout(150);
  await usernameInput.click();
  await usernameInput.pressSequentially("manager-e2e", { delay: 35 });
  await page.waitForTimeout(150);
  const formState = await loginForm.evaluate((form) => {
    const username = form.querySelector("#manager-username");
    const password = form.querySelector("#manager-password");
    const submit = form.querySelector('button[type="submit"]');
    return {
      username: username instanceof HTMLInputElement ? username.value : null,
      passwordFilled: password instanceof HTMLInputElement && password.value.length > 0,
      submitDisabled: submit instanceof HTMLButtonElement ? submit.disabled : null,
      formCount: document.querySelectorAll("form").length,
    };
  });
  if (
    formState.username !== "manager-e2e" ||
    !formState.passwordFilled ||
    formState.submitDisabled !== false
  ) {
    const inputSnapshot = await page.locator("input").evaluateAll((inputs) =>
      inputs.map((input) => ({
        id: input.id,
        name: input.name,
        type: input.type,
        value: input.type === "password" ? "[redacted]" : input.value,
        required: input.required,
        disabled: input.disabled,
      })),
    );
    const formSnapshot = await page.locator("form").evaluateAll((forms) =>
      forms.map((form) => ({
        id: form.id,
        action: form.action,
        method: form.method,
        text: form.innerText,
        inputIds: Array.from(form.querySelectorAll("input")).map((input) => input.id),
      })),
    );
    throw new Error(
      `Login form inputs were not retained. Form state: ${JSON.stringify(formState)}\\nInputs: ${JSON.stringify(inputSnapshot)}\\nForms: ${JSON.stringify(formSnapshot)}`,
    );
  }

  await loginForm.evaluate((form) => {
    if (!(form instanceof HTMLFormElement)) {
      throw new Error("Manager login form was not found");
    }
    form.requestSubmit();
  });
  try {
    await page.waitForURL((url) => url.pathname.endsWith("/manager"), {
      timeout: 10000,
    });
  } catch (error) {
    const visibleText = await page.locator("body").innerText().catch(() => "");
    throw new Error(
      `Manager login did not reach the protected dashboard. URL: ${page.url()}\\nForm state: ${JSON.stringify(formState)}\\nAPI requests: ${JSON.stringify(requests)}\\nBrowser errors: ${JSON.stringify(browserErrors)}\\nVisible page: ${visibleText}\\nCause: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const loginRequests = requests.filter(
    ({ path }) => path === "/api/auth/login" && methodIsPost(requests, path),
  );
  assert.ok(loginRequests.length > 0, "manager login endpoint must be called");

  const employeeWrites = requests.filter(
    ({ path, method }) =>
      /^\/api\/employees(?:\/|$)/.test(path) &&
      ["POST", "PUT", "PATCH", "DELETE"].includes(method),
  );
  assert.deepEqual(
    employeeWrites,
    [],
    "manager login must not create, update, or delete employees",
  );

  const employeeReads = requests.filter(
    ({ path, method }) =>
      (path.endsWith("/") ? path.slice(0, -1) : path) === "/api/employees" && method === "GET",
  );
  assert.ok(
    employeeReads.length > 0,
    `manager login must fetch the employee list. Observed API requests: ${JSON.stringify(requests)}`,
  );

  console.log(
    "PASS: authenticated manager login hydrates employees without employee mutation requests.",
  );
} finally {
  await context.close();
  await browser.close();
}

function methodIsPost(entries, path) {
  return entries.some((entry) => entry.path === path && entry.method === "POST");
}
