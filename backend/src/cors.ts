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

export function rejectUntrustedOrigin(
  request: Request,
  env: CorsEnvironment,
  allowLocalhostWithoutConfig = false,
): Response | null {
  if (isRequestOriginAllowed(request, env, allowLocalhostWithoutConfig)) {
    return null;
  }

  return new Response(
    JSON.stringify({
      ok: false,
      error: "مصدر الطلب غير مسموح به.",
    }),
    {
      status: 403,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        vary: "Origin",
      },
    },
  );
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
