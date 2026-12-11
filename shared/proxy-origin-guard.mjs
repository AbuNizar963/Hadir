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
