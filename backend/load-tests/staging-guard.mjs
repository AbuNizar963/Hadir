import { HADIR_STAGING_API_ORIGIN } from "../../shared/deployment-origins.mjs";

const PRODUCTION_HOSTS = new Set([
  "hadir-9rq.pages.dev",
  "hadir-api.abunizar963.workers.dev",
]);

const PRODUCTION_HOST_SUFFIXES = [
  ".hadir-9rq.pages.dev",
];

function isProductionHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  return PRODUCTION_HOSTS.has(host) ||
    PRODUCTION_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

// Pin the API target to the dedicated Worker declared by wrangler.stage.jsonc.
// A generic hostname containing "stage" is not a sufficient safety boundary.
const STAGING_API_HOST = new URL(HADIR_STAGING_API_ORIGIN).hostname;

function parseHttpsOrigin(value, label) {
  let parsed;
  try {
    parsed = new URL(String(value || ""));
  } catch {
    throw new Error(label + " must be a valid absolute URL");
  }
  if (parsed.protocol !== "https:")
    throw new Error(label + " must use HTTPS");
  if (parsed.username || parsed.password || parsed.search || parsed.hash)
    throw new Error(label + " must not contain credentials, query, or fragment");
  if (parsed.pathname !== "/" && parsed.pathname !== "")
    throw new Error(label + " must be an origin without a path");
  return parsed;
}

function isValidCalendarDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const [year, month, day] = String(value).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

export function resolveStagingLoadTarget({
  baseUrl,
  origin,
  confirmation,
  date,
}) {
  if (confirmation !== "YES_I_CONFIRM_STAGING_ONLY")
    throw new Error("Explicit staging-only confirmation is required");

  const api = parseHttpsOrigin(baseUrl, "HADIR_STAGING_URL");
  const app = parseHttpsOrigin(origin, "HADIR_STAGING_ORIGIN");

  if (isProductionHost(api.hostname) || isProductionHost(app.hostname))
    throw new Error("Production hosts are forbidden for load testing");

  if (api.hostname.toLowerCase() !== STAGING_API_HOST)
    throw new Error("HADIR_STAGING_URL must target the dedicated Hadir staging Worker hostname");
  if (api.port)
    throw new Error("HADIR_STAGING_URL must use the standard HTTPS port");

  if (!isValidCalendarDay(date))
    throw new Error("HADIR_LOAD_TEST_DATE must be a real YYYY-MM-DD calendar date");

  return {
    baseUrl: api.origin,
    origin: app.origin,
    date: String(date),
  };
}
