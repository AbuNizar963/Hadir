# AI provider timeouts and data isolation

## Request limits

- Gemini uses a 15-second deadline. Its HTTP request receives an AbortSignal, and the Worker enables the request-signal compatibility flag so client disconnects can cancel the fetch. Gemini tries its configured secondary Gemini model within the same bounded request.
- Cloudflare Workers AI uses a 10-second response deadline and `rejectIfBusy: true` so capacity queues do not silently extend request latency. The current documented AI binding options do not expose an AbortSignal; the Worker stops waiting and returns 504/499, but cannot claim that an already accepted remote inference was canceled.
- Both providers return explicit timeout/cancellation statuses. The API does not silently switch a user's selected provider to a different provider because the prompt may contain tenant-specific HR data.

## Caching policy

AI prompts and responses are intentionally not cached. Manager and employee prompts include organization- and user-scoped HR analytics; a cache would require a verified tenant, user, role, permission, data-version, and provider key, plus explicit invalidation on every relevant data change. Until those boundaries are implemented and tested, no response cache is safer than a potentially cross-tenant or stale result.

## Operational limits

The timeout is a response deadline, not proof of provider-side cancellation for Workers AI. Staging tests must measure provider latency, timeout frequency, and per-provider cost before changing either deadline or enabling caching.
