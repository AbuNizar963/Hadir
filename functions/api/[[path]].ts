import {
  isCrossOriginProxyRequest,
  resolveProxyApiOrigin,
} from "../../shared/proxy-origin-guard.mjs";

function upstreamUrl(
  request: Request,
  path: string | undefined,
  apiOrigin: string,
): URL {
  const suffix = String(path || "").replace(/^\/+/, "");
  const url = new URL(apiOrigin + "/api/" + suffix);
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
        vary: "Origin, Sec-Fetch-Site",
      },
    },
  );
}

function unavailableProxyResponse(): Response {
  return new Response(
    JSON.stringify({
      ok: false,
      error: "واجهة API غير مهيأة لبيئة المعاينة هذه.",
    }),
    {
      status: 503,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "retry-after": "60",
        vary: "Origin, Sec-Fetch-Site",
      },
    },
  );
}

export async function onRequest(context: any): Promise<Response> {
  const { request, params } = context;
  if (isCrossOriginProxyRequest(request)) return forbiddenOriginResponse();

  const requestOrigin = new URL(request.url).origin;
  const apiOrigin = resolveProxyApiOrigin(
    requestOrigin,
    context.env?.HADIR_API_ORIGIN,
  );
  if (!apiOrigin) return unavailableProxyResponse();

  const path = Array.isArray(params?.path)
    ? params.path.join("/")
    : String(params?.path || "");
  const target = upstreamUrl(request, path, apiOrigin);

  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("content-length");
  headers.set("origin", requestOrigin);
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
  // Preserve the native 101 WebSocket response; wrapping it in a new Response is invalid.
  if (response.status === 101) return response;

  const responseHeaders = new Headers(response.headers);
  for (const name of [
    "access-control-allow-origin",
    "access-control-allow-credentials",
    "access-control-allow-headers",
    "access-control-allow-methods",
  ]) {
    responseHeaders.delete(name);
  }
  responseHeaders.set("cache-control", "no-store");
  responseHeaders.set("x-content-type-options", "nosniff");
  responseHeaders.set("referrer-policy", "no-referrer");
  responseHeaders.set("vary", "Origin, Sec-Fetch-Site");

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: responseHeaders,
  });
}
