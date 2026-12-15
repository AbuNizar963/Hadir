export type CorsEnvironment = {
  APP_ORIGIN?: string;
  APP_ORIGINS?: string;
};

function configuredOrigins(env: CorsEnvironment): string[] {
  return [env.APP_ORIGIN || "", env.APP_ORIGINS || ""]
    .flatMap((value) => value.split(","))
    .map((value) => value.trim().replace(/\/$/, ""))
    .filter(Boolean);
}

/**
 * Resolve credentialed CORS origins using an explicit allowlist.
 * An empty result means the response must not expose Access-Control-Allow-Origin.
 */
export function isRequestOriginAllowed(
  request: Request,
  env: CorsEnvironment,
  allowLocalhostWithoutConfig = false,
): boolean {
  const incoming = String(request.headers.get("origin") || "")
    .trim()
    .replace(/\/$/, "");
  return !incoming || resolveAllowedOrigin(
    request,
    env,
    allowLocalhostWithoutConfig,
  ) === incoming;
}

export function resolveAllowedOrigin(
  request: Request,
  env: CorsEnvironment,
  allowLocalhostWithoutConfig = false,
): string {
  const incoming = String(request.headers.get("origin") || "")
    .trim()
    .replace(/\/$/, "");
  const allowed = configuredOrigins(env);

  if (!incoming) return allowed[0] || "";
  if (allowed.includes(incoming)) return incoming;

  if (
    allowLocalhostWithoutConfig &&
    allowed.length === 0 &&
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(incoming)
  ) {
    return incoming;
  }

  return "";
}
