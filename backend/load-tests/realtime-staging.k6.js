import http from "k6/http";
import { check } from "k6";
import ws from "k6/ws";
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

const stages = [];
for (const level of allowedLoadLevels) {
  if (level > maxVus) break;
  stages.push(
    { duration: "1m", target: level },
    { duration: "2m", target: level },
  );
}
stages.push({ duration: "1m", target: 0 });

const holdMs = Number(__ENV.HADIR_WS_HOLD_MS || "60000");

export const options = {
  stages,
  thresholds: {
    ws_connecting: ["p(95)<3000"],
    ws_session_duration: ["p(95)>=" + Math.floor(holdMs * 0.9)],
    checks: ["rate>0.98"],
  },
};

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
        "x-device-id": "hadir-staging-realtime-setup",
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
  return { token: payload.token };
}

export default function (data) {
  const url =
    target.baseUrl.replace(/^https:/, "wss:") +
    "/api/realtime?token=" +
    encodeURIComponent(data.token);

  const response = ws.connect(
    url,
    {
      headers: { origin: target.origin },
      tags: { name: "staging-realtime-connect" },
      timeout: "30s",
    },
    (socket) => {
      socket.on("open", () => {
        socket.setTimeout(() => socket.close(), holdMs);
      });
      socket.on("error", () => {
        socket.close();
      });
    },
  );

  check(response, {
    "realtime WebSocket upgrade returns 101": (result) =>
      result && result.status === 101,
  });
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
    "staging realtime session is revoked": (result) =>
      result.status === 200 || result.status === 204,
  });
}
