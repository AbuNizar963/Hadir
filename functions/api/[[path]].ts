import {
  HADIR_PRODUCTION_API_ORIGIN,
  HADIR_PRODUCTION_APP_ORIGIN,
} from "../../shared/deployment-origins.mjs";
import { isCrossOriginProxyRequest } from "../../shared/proxy-origin-guard.mjs";

function upstreamUrl(request: Request, path?: string): URL {
  const suffix = String(path || "").replace(/^\\/+/, "");
  const url = new URL(`${HADIR_PRODUCTION_API_ORIGIN}/api/${suffix}`);
  url.search = new URL(request.url).search;
  return url;
}

function forbiddenOriginResponse(): Response {
  return new Response(
    JSON.stringify({ ok: false, error: "مصدر الطلب غير مسموح به." }),
    {
      status: 403,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "vary": "Origin, Sec-Fetch-Site",
      },
    },
  );
}

export async function onRequest(context: any): Promise<Response> {
  const { request, params } = context;

  // Pages is the browser-facing same-origin boundary. Do not forward session
  // cookies from cross-origin browser requests to the API Worker.
  if (isCrossOriginProxyRequest(request)) {
    return forbiddenOriginResponse();
  }

  const path = Array.isArray(params?.path)
    ? params.path.join("/")
    : String(params?.path || "");
  const target = upstreamUrl(request, path);
  const headers = new Headers(request.headers);

  headers.delete("host");
  headers.delete("content-length");
  // The upstream call is server-to-server. Use the canonical Pages origin so
  // preview deployments follow the same trusted proxy path.
  headers.set("origin", HADIR_PRODUCTION_APP_ORIGIN);
  headers.set("x-hadir-proxy", "cloudflare-pages");

  const init: RequestInit = {
    method: request.method,
    headers,
    redirect: "manual",
  };

  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = request.body;
  }

  const response = await fetch(target.toString(), init);
  const responseHeaders = new Headers(response.headers);
  responseHeaders.delete("access-control-allow-origin");
  responseHeaders.delete("access-control-allow-credentials");
  responseHeaders.delete("access-control-allow-headers");
  responseHeaders.delete("access-control-allow-methods");
  responseHeaders.set("cache-control", "no-store");
  responseHeaders.set("vary", "Origin, Sec-Fetch-Site");

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: responseHeaders,
  });
}
