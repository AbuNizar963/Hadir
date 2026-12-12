import {
  HADIR_PRODUCTION_API_ORIGIN,
  resolveHadirApiOrigin,
} from "../../shared/deployment-origins.mjs";

const CANONICAL_API_URL =
  typeof window !== "undefined"
    ? resolveHadirApiOrigin(window.location.hostname, window.location.origin)
    : HADIR_PRODUCTION_API_ORIGIN;

const configuredApiUrl = String(import.meta.env?.VITE_API_URL || "")
  .trim()
  .replace(/\/$/, "");

export const BACKEND_API_URL = configuredApiUrl || CANONICAL_API_URL;

export function getBackendApiUrl(path = ""): string {
  if (!path) return BACKEND_API_URL;
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${BACKEND_API_URL}${normalizedPath}`;
}
