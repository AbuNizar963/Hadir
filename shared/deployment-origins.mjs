// Canonical public origins shared by the browser, Pages proxy, and CI workflows.
export const HADIR_PRODUCTION_APP_ORIGIN = "https://hadir-9rq.pages.dev";
export const HADIR_PRODUCTION_API_ORIGIN = "https://hadir-api.abunizar963.workers.dev";
export const HADIR_STAGING_APP_ORIGIN = "https://hadir-stage.pages.dev";
export const HADIR_STAGING_API_ORIGIN = "https://hadir-api-rollout-stage.abunizar963.workers.dev";

export function resolveHadirApiOrigin(hostname, pageOrigin) {
  const host = String(hostname || "").trim().toLowerCase();
  const isLocalDevelopmentHost = host === "localhost" || host === "127.0.0.1";
  const fallbackOrigin = isLocalDevelopmentHost
    ? `http://${host}:8080`
    : HADIR_PRODUCTION_APP_ORIGIN;

  // Local browser requests stay same-origin and are forwarded by Vite. Sending
  // them directly to the production Worker would fail its production CORS list.
  return String(pageOrigin || fallbackOrigin).replace(/\/$/, "");
}

export function createHadirDevApiProxyOptions() {
  return {
    target: HADIR_PRODUCTION_API_ORIGIN,
    changeOrigin: true,
    secure: true,
    ws: true,
    headers: {
      origin: HADIR_PRODUCTION_APP_ORIGIN,
    },
  };
}
