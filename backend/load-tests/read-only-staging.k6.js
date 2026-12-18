import http from "k6/http";
import { check, sleep } from "k6";
import { resolveStagingLoadTarget } from "./staging-guard.mjs";

const target = resolveStagingLoadTarget({
  baseUrl: __ENV.HADIR_STAGING_URL,
  origin: __ENV.HADIR_STAGING_ORIGIN,
  confirmation: __ENV.HADIR_STAGING_CONFIRM,
  date: __ENV.HADIR_LOAD_TEST_DATE,
});

const allowedLoadLevels = [25, 100, 250, 500, 1000];
const maxVus = Number(__ENV.HADIR_MAX_VUS || "25");
if (!allowedLoadLevels.includes(maxVus))
  throw new Error("HADIR_MAX_VUS must be one of 25, 100, 250, 500, or 1000");

const rampStages = [];
for (const level of allowedLoadLevels) {
  if (level > maxVus) break;
  rampStages.push(
    { duration: "1m", target: level },
    { duration: "2m", target: level },
  );
}
rampStages.push({ duration: "1m", target: 0 });

const p95Budget = Number(__ENV.HADIR_P95_BUDGET_MS || "2500");
const p99Budget = Number(__ENV.HADIR_P99_BUDGET_MS || "5000");

export const options = {
  stages: rampStages,
  thresholds: {
    http_req_failed: ["rate<0.02"],
    http_req_duration: [
      "p(95)<" + p95Budget,
      "p(99)<" + p99Budget,
    ],
  },
};

const headers = (token, name) => ({
  headers: {
    authorization: "Bearer " + token,
    origin: target.origin,
    "x-device-id": "hadir-staging-load-" + __VU,
  },
  tags: { name },
  timeout: "30s",
});

export function setup() {
  const response = http.post(
    target.baseUrl + "/api/auth/login",
    JSON.stringify({
      username: __ENV.HADIR_STAGING_MANAGER_USERNAME,
      password: __ENV.HADIR_STAGING_MANAGER_PASSWORD,
    }),
    {
      headers: {
        "content-type": "application/json",
        origin: target.origin,
        "x-device-id": "hadir-staging-load-setup",
      },
      timeout: "30s",
      tags: { name: "staging-manager-login" },
    },
  );

  let payload = null;
  try {
    payload = response.json();
  } catch {
    payload = null;
  }

  if (
    response.status !== 200 ||
    payload?.kind !== "admin" ||
    payload?.user?.role !== "manager" ||
    typeof payload?.token !== "string" ||
    !payload.token
  ) {
    throw new Error(
      "Staging login failed: provide a valid synthetic manager account scoped to the staging organization",
    );
  }

  const timezoneResponse = http.get(
    target.baseUrl + "/api/system/timezone",
    headers(payload.token, "staging-timezone-preflight"),
  );
  let timezonePayload = null;
  try {
    timezonePayload = timezoneResponse.json();
  } catch {
    timezonePayload = null;
  }
  if (
    timezoneResponse.status !== 200 ||
    typeof timezonePayload?.timezone !== "string" ||
    typeof timezonePayload?.serverNow !== "string"
  ) {
    throw new Error("Could not verify the staging organization's current timezone/date");
  }
  const dateParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezonePayload.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(timezonePayload.serverNow));
  const datePart = (type) =>
    dateParts.find((part) => part.type === type)?.value || "";
  const currentOrganizationDay =
    datePart("year") + "-" + datePart("month") + "-" + datePart("day");
  if (target.date !== currentOrganizationDay) {
    throw new Error(
      "HADIR_LOAD_TEST_DATE must equal the current date in the staging organization's timezone (" +
        currentOrganizationDay +
        "); historical attendance-center requests are excluded from this read-only workload",
    );
  }

  return { token: payload.token };
}

function readEndpoint(token, name, path) {
  const response = http.get(
    target.baseUrl + path,
    headers(token, name),
  );
  check(response, {
    [name + " returns HTTP 200"]: (result) => result.status === 200,
  });
}

export default function (data) {
  readEndpoint(data.token, "api-me", "/api/me");
  readEndpoint(
    data.token,
    "employee-directory-page",
    "/api/employees?page=1&pageSize=20",
  );
  readEndpoint(
    data.token,
    "manager-daily-status",
    "/api/manager/daily-status?date=" + encodeURIComponent(target.date),
  );
  readEndpoint(
    data.token,
    "manager-attendance-center",
    "/api/manager/attendance-center?date=" +
      encodeURIComponent(target.date) +
      "&from=" +
      encodeURIComponent(target.date) +
      "&to=" +
      encodeURIComponent(target.date),
  );
  sleep(1);
}

export function teardown(data) {
  const response = http.post(
    target.baseUrl + "/api/auth/logout",
    JSON.stringify({}),
    {
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + data.token,
        origin: target.origin,
      },
      timeout: "30s",
      tags: { name: "staging-manager-logout" },
    },
  );
  check(response, {
    "staging load-test session is revoked": (result) =>
      result.status === 200 || result.status === 204,
  });
}
