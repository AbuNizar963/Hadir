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
  const prefix = String(__ENV.HADIR_STAGING_REALTIME_MANAGER_PREFIX || "").trim();
  const password = String(__ENV.HADIR_STAGING_REALTIME_MANAGER_PASSWORD || "");
  if (!prefix || !password)
    throw new Error("Provide a synthetic manager username prefix and password");

  const tokens = [];
  const batchSize = 10;
  for (let start = 0; start < maxVus; start += batchSize) {
    const size = Math.min(batchSize, maxVus - start);
    const requests = Array.from({ length: size }, (_, offset) => {
      const accountNumber = String(start + offset + 1).padStart(4, "0");
      return {
        method: "POST",
        url: target.baseUrl + "/api/auth/login",
        body: JSON.stringify({ username: prefix + accountNumber, password }),
        params: {
          headers: {
            "content-type": "application/json",
            origin: target.origin,
            "x-device-id": "hadir-stage-realtime-" + accountNumber,
          },
          timeout: "30s",
          tags: { name: "staging-realtime-manager-login" },
        },
      };
    });
    const responses = http.batch(requests);
    for (const response of responses) {
      let payload = null;
      try { payload = response.json(); } catch { payload = null; }
      if (
        response.status !== 200 || payload?.kind !== "admin" ||
        payload?.user?.role !== "manager" || typeof payload?.token !== "string" ||
        !payload.token
      ) {
        throw new Error("Staging login failed: seed one distinct synthetic manager per VU in the staging organization");
      }
      tokens.push(payload.token);
    }
  }
  return { tokens };
}

export default function (data) {
  const token = data.tokens[__VU - 1];
  if (!token) throw new Error("No unique synthetic manager token assigned to this VU");
  const url =
    target.baseUrl.replace(/^https:/, "wss:") +
    "/api/realtime";

  const response = ws.connect(
    url,
    {
      headers: {
        origin: target.origin,
        cookie: "hadir_session=" + encodeURIComponent(token),
      },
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
  for (let start = 0; start < data.tokens.length; start += 25) {
    const tokens = data.tokens.slice(start, start + 25);
    const requests = tokens.map((token) => ({
      method: "POST",
      url: target.baseUrl + "/api/auth/logout",
      body: JSON.stringify({}),
      params: {
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + token,
          origin: target.origin,
        },
        timeout: "30s",
        tags: { name: "staging-realtime-manager-logout" },
      },
    }));
    const responses = http.batch(requests);
    check(responses, {
      "all staging realtime sessions are revoked": (results) =>
        results.every((result) => result.status === 200 || result.status === 204),
    });
  }
}
