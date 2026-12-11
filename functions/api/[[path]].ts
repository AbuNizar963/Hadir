import {
  HADIR_PRODUCTION_API_ORIGIN,
  HADIR_PRODUCTION_APP_ORIGIN,
} from "../../shared/deployment-origins.mjs";
import { isCrossOriginProxyRequest } from "../../shared/proxy-origin-guard.mjs";

function upstreamUrl(request: Request, path?: string): URL {
  const suffix = String(path || "").replace(/^\/+/, "");
  const url = new URL(HADIR_PRODUCTION_API_ORIGIN + "/api/" + suffix);
  url.search = new URL(request.url).search;
  return url;
}

function forbiddenOriginResponse(): Response {
  return new Response(JSON.stringify({ ok: false, error: "مصدر الطلب غير مسموح به." }), {
    status: 403,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", vary: "Origin, Sec-Fetch-Site" },
  });
}

export async function onRequest(context: any): Promise<Response> {
  const { request, params } = context;
  if (isCrossOriginProxyRequest(request)) return forbiddenOriginResponse();
  const path = Array.isArray(params?.path) ? params.path.join("/") : String(params?.path || "");
  const target = upstreamUrl(request, path);
  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("content-length");
  headers.set("origin", HADIR_PRODUCTION_APP_ORIGIN);
  headers.set("x-hadir-proxy", "cloudflare-pages");
  const init: RequestInit = { method: request.method, headers, redirect: "manual" };
  if (request.method !== "GET" && request.method !== "HEAD") init.body = request.body;
  const response = await fetch(target.toString(), init);
  // Preserve the native 101 WebSocket response; wrapping it in a new Response is invalid.
  if (response.status === 101) return response;
  const responseHeaders = new Headers(response.headers);
  for (const name of ["access-control-allow-origin", "access-control-allow-credentials", "access-control-allow-headers", "access-control-allow-methods"]) responseHeaders.delete(name);
  responseHeaders.set("cache-control", "no-store");
  responseHeaders.set("x-content-type-options", "nosniff");
  responseHeaders.set("referrer-policy", "no-referrer");
  responseHeaders.set("vary", "Origin, Sec-Fetch-Site");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: responseHeaders });
}
