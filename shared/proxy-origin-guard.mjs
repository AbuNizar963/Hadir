import {
  HADIR_PRODUCTION_API_ORIGIN,
  HADIR_PRODUCTION_APP_ORIGIN,
  HADIR_STAGING_APP_ORIGIN,
  HADIR_STAGING_API_ORIGIN,
} from "./deployment-origins.mjs";

// Preview Pages deployments must never silently proxy to production data.
function parseHttpsOrigin(value) {
  let parsed;
  try {
    parsed = new URL(String(value || "").trim());
  } catch {
    return null;
  }

  if (
    parsed.protocol !== "https:" ||
    parsed.port ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.pathname !== "/" && parsed.pathname !== "")
  ) {
    return null;
  }

  return parsed.origin;
}

export function resolveProxyApiOrigin(requestOrigin, configuredApiOrigin) {
  const pageOrigin = parseHttpsOrigin(requestOrigin);
  if (!pageOrigin) return null;

  if (pageOrigin === HADIR_PRODUCTION_APP_ORIGIN) {
    return HADIR_PRODUCTION_API_ORIGIN;
  }

  // The dedicated staging Pages origin is permanently bound to the staging
  // Worker. It never depends on mutable Pages environment configuration.
  if (pageOrigin === HADIR_STAGING_APP_ORIGIN) {
    return HADIR_STAGING_API_ORIGIN;
  }

  const apiOrigin = parseHttpsOrigin(configuredApiOrigin);
  if (!apiOrigin) return null;

  const apiHostname = new URL(apiOrigin).hostname;
  const productionApiHostname = new URL(HADIR_PRODUCTION_API_ORIGIN).hostname;
  const stagingApiHostname = new URL(HADIR_STAGING_API_ORIGIN).hostname;

  if (
    apiHostname === productionApiHostname ||
    apiHostname !== stagingApiHostname
  ) {
    return null;
  }

  return apiOrigin;
}

// The Pages Function is the browser-facing same-origin API boundary.
// Reject cross-origin browser requests before forwarding cookies to the Worker.
export function isCrossOriginProxyRequest(request) {
  const requestOrigin = new URL(request.url).origin;
  const suppliedOrigin = request.headers.get("origin");
  const fetchSite = String(request.headers.get("sec-fetch-site") || "").toLowerCase();

  if (suppliedOrigin && suppliedOrigin !== requestOrigin) return true;
  if (fetchSite === "cross-site") return true;
  return false;
}
