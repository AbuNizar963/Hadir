// Canonical public origins shared by the browser, Pages proxy, and CI workflows.
export const HADIR_PRODUCTION_APP_ORIGIN = "https://hadir-9rq.pages.dev";
export const HADIR_PRODUCTION_API_ORIGIN = "https://hadir-api.abunizar963.workers.dev";

export function resolveHadirApiOrigin(hostname, pageOrigin) {
  const host = String(hostname || "").trim().toLowerCase();
  if (host === "localhost" || host === "127.0.0.1") {
    return HADIR_PRODUCTION_API_ORIGIN;
  }
  return String(pageOrigin || HADIR_PRODUCTION_APP_ORIGIN).replace(/\\/$/, "");
}
