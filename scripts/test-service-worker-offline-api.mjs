import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const serviceWorkerSource = await readFile(
  new URL("../public/sw.js", import.meta.url),
  "utf8",
);

function createServiceWorkerHarness({
  scope = "https://hadir.example/",
  fetchImplementation = async () => {
    throw new TypeError("Network unavailable");
  },
  cachedResponses = new Map(),
} = {}) {
  const listeners = new Map();
  const cacheLookups = [];
  const self = {
    location: new URL(scope),
    registration: { scope },
    clients: {
      matchAll: async () => [],
      claim: async () => undefined,
      openWindow: async () => undefined,
    },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    skipWaiting: async () => undefined,
  };
  const caches = {
    match: async (key) => {
      cacheLookups.push(key);
      const cacheKey = typeof key === "string" ? key : key.url;
      return cachedResponses.get(cacheKey) || null;
    },
    open: async () => ({ add: async () => undefined }),
    keys: async () => [],
    delete: async () => true,
  };
  const sandbox = {
    self,
    caches,
    fetch: fetchImplementation,
    URL,
    Request,
    Response,
    Promise,
    JSON,
    String,
    Number,
    Set,
  };

  vm.runInNewContext(serviceWorkerSource, sandbox, {
    filename: "public/sw.js",
  });

  return {
    cacheLookups,
    async dispatchFetch(request) {
      let responsePromise;
      listeners.get("fetch")({
        request,
        respondWith(promise) {
          responsePromise = promise;
        },
      });
      return responsePromise;
    },
  };
}

{
  const harness = createServiceWorkerHarness();
  const request = new Request("https://hadir.example/api/employees");

  const response = await harness.dispatchFetch(request);

  assert.equal(response.status, 503);
  assert.match(response.headers.get("content-type") || "", /application\\/json/i);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    error: "SERVICE_UNAVAILABLE",
    message: "الخدمة غير متاحة حالياً. تحقق من اتصالك وحاول مجدداً.",
  });
  assert.equal(
    harness.cacheLookups.length,
    0,
    "offline API requests must never fall back to cached app-shell HTML",
  );
}

{
  const scope = "https://hadir.example/portal/";
  const harness = createServiceWorkerHarness({ scope });
  const request = new Request("https://hadir.example/portal/api/auth/session");

  const response = await harness.dispatchFetch(request);

  assert.equal(response.status, 503);
  assert.equal(harness.cacheLookups.length, 0);
}

{
  const shellUrl = "https://hadir.example/";
  const cachedShell = new Response("<!doctype html><title>Hadir</title>", {
    headers: { "Content-Type": "text/html" },
  });
  const harness = createServiceWorkerHarness({
    cachedResponses: new Map([[shellUrl, cachedShell]]),
  });
  const request = new Request("https://hadir.example/dashboard");

  const response = await harness.dispatchFetch(request);

  assert.equal(response.status, 200);
  assert.match(await response.text(), /Hadir/);
  assert.equal(
    harness.cacheLookups.length,
    2,
    "non-API navigation must retain its existing offline app-shell fallback",
  );
}

{
  const harness = createServiceWorkerHarness();
  const crossOriginRequest = new Request("https://api.example.net/employees");
  const responsePromise = await harness.dispatchFetch(crossOriginRequest);

  assert.equal(responsePromise, undefined);
  assert.equal(
    harness.cacheLookups.length,
    0,
    "cross-origin requests must remain outside this service worker handler",
  );
}

{
  const harness = createServiceWorkerHarness();
  const postRequest = new Request("https://hadir.example/api/auth/login", {
    method: "POST",
  });
  const responsePromise = await harness.dispatchFetch(postRequest);

  assert.equal(responsePromise, undefined);
  assert.equal(
    harness.cacheLookups.length,
    0,
    "non-GET API requests must remain untouched",
  );
}

console.log("Service worker offline API handling: all cases passed.");
