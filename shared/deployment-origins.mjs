// Canonical public origins shared by the browser, Pages proxy, and CI workflows.
export const HADIR_PRODUCTION_APP_ORIGIN = "https://hadir-9rq.pages.dev";
export const HADIR_PRODUCTION_API_ORIGIN = "https://hadir-api.abunizar963.workers.dev";

export function resolveHadirApiOrigin(hostname, pageOrigin) {
  const host = String(hostname || "").trim().toLowerCase();
  const normalizedPageOrigin = String(
    pageOrigin || HADIR_PRODUCTION_APP_ORIGIN,
  ).replace(/\/$/, "");

  // Local browser requests stay same-origin and are forwarded by Vite. Sending
  // them directly to the production Worker would fail its production CORS list.
  if (host === "localhost" || host === "127.0.0.1") {
    return normalizedPageOrigin;
  }

  return normalizedPageOrigin;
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
