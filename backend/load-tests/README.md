# Staging-only load test harness

These k6 scripts are intentionally fail-closed. They are not production smoke tests and must never target the production Worker or Pages app.

## Preconditions

1. Deploy the candidate Worker to a dedicated staging environment using `backend/wrangler.stage.jsonc`. Its D1 binding must point to `hadir-rollout-stage-20261203`, not `hadir`.
2. The expected Worker hostname from the stage config name and the account's Workers subdomain is `https://hadir-api-rollout-stage.abunizar963.workers.dev`. A read-only Cloudflare inspection could not find `hadir-api-rollout-stage`; the staging Worker is **not deployed or verified**. Do not run either script until that dedicated Worker is deployed and its URL and D1 binding are confirmed.
3. Set `APP_ORIGIN` or `APP_ORIGINS` on the staging Worker to the exact staging request origin; the current `wrangler.stage.jsonc` does not yet define this allowlist. No staging Pages origin has been verified yet. If a Pages preview app is used, configure its **Preview** environment variable `HADIR_API_ORIGIN` to the dedicated staging Worker origin before opening it. The Pages API proxy now fails closed with HTTP 503 when a preview has no isolated API configured, and it rejects the production API as a preview target. Never use a Pages preview as a staging app while it is pointed at production.
4. Seed synthetic employees and, for the Realtime workload, one distinct synthetic **manager** account per VU (up to 1000). Each manager must be scoped to the synthetic organization. A shared account is invalid for socket-concurrency testing because Realtime enforces a per-user connection limit.
5. Use no production usernames, passwords, tokens, employee records, or personal data.
6. Confirm that the selected `HADIR_LOAD_TEST_DATE` is the current date in the staging organization's configured timezone. The HTTP script checks this against `GET /api/system/timezone` before starting the VU workload. This keeps the attendance-center request on its read-only current-day path; historical report requests may materialize reporting facts.

Do not run until the staging deployment and synthetic dataset have been independently verified.

## Environment

Set these values in a protected shell/CI secret context. Do not commit credentials or place them in source files.

- `HADIR_STAGING_URL`: exact HTTPS origin `https://hadir-api-rollout-stage.abunizar963.workers.dev`, but only after that Worker is deployed and verified.
- `HADIR_STAGING_ORIGIN`: HTTPS origin of the staging Pages/preview app allowed by staging CORS.
- `HADIR_STAGING_CONFIRM=YES_I_CONFIRM_STAGING_ONLY`: mandatory explicit confirmation.
- `HADIR_STAGING_MANAGER_USERNAME` and `HADIR_STAGING_MANAGER_PASSWORD`: synthetic manager credentials for the HTTP script only.
- `HADIR_STAGING_REALTIME_MANAGER_PREFIX` and `HADIR_STAGING_REALTIME_MANAGER_PASSWORD`: synthetic Realtime manager account prefix/password. Accounts must be named `<prefix>0001` through `<prefix><VU count padded to 4 digits>`.
- `HADIR_LOAD_TEST_DATE`: current staging-organization local date in `YYYY-MM-DD`.
- `HADIR_MAX_VUS`: one of `25`, `100`, `250`, `500`, or `1000`; defaults to `25`.
- Optional HTTP budgets: `HADIR_P95_BUDGET_MS` (default 2500) and `HADIR_P99_BUDGET_MS` (default 5000).
- Optional WebSocket hold: `HADIR_WS_HOLD_MS` (default 60000).

The guard accepts only the exact expected staging Worker hostname and rejects HTTP, credentials/query/path-bearing URLs, non-standard ports, missing confirmation, invalid dates, the production Worker, and both the production Pages hostname and its per-deployment `*.hadir-9rq.pages.dev` aliases. The k6 scripts call the staging Worker directly; `HADIR_STAGING_ORIGIN` is the request Origin header and does not route traffic through a Pages preview.

## Read-only HTTP workload

From the `backend` directory:

```sh
k6 run --summary-export=load-tests/http-summary.json load-tests/read-only-staging.k6.js
```

The script creates one manager session in setup, shares that token among VUs, and revokes it in teardown. Each iteration reads:

- `GET /api/me`
- `GET /api/employees?page=1&pageSize=20`
- `GET /api/manager/daily-status?date=...`
- `GET /api/manager/attendance-center?date=...&from=...&to=...`

No employee, attendance, leave, payroll, or settings write is part of this workload. Login/logout are the only session lifecycle writes.

## Realtime WebSocket workload

Run separately so HTTP and WebSocket results can be attributed independently:

```sh
k6 run --summary-export=load-tests/realtime-summary.json load-tests/realtime-staging.k6.js
```

Each VU opens an authenticated `/api/realtime` WebSocket using its own manager account's HttpOnly session cookie (never a query-string token), holds it for the configured interval, then closes it. Setup and teardown create/revoke those sessions in bounded batches of at most 10/25.

## Ramp sequence and stop conditions

The scripts ramp through 25, 100, 250, 500, and 1000 VUs, holding each reached level for two minutes. `HADIR_MAX_VUS` caps the highest stage; begin at 25 and inspect results before raising it.

Stop immediately if any of these occurs:
- staging begins returning authentication/scope errors or unexpected writes;
- sustained 5xx, 429, or WebSocket upgrade failures;
- D1 errors/throttling, queue growth, Worker CPU/duration pressure, or unexpected R2 activity;
- the observed error rate or latency exceeds the configured thresholds.

Capture P50/P95/P99, request failure rate, status-code distribution, WebSocket connection success/duration, D1 metrics, queue depth, Worker CPU/duration, and Cloudflare usage/cost. Do not interpret k6 HTTP results alone as proof of 1000-user readiness.

## Important limitations

- The scripts have **not** been run: Cloudflare did not find the staging Worker, the staging Pages/CORS origin is unverified, and no synthetic account pool has been verified. The remote staging D1 ledger is behind the repository staging migrations and must be brought forward only after reviewing the pending migrations. The stage config also lacks isolated R2 bindings and AI/Browser parity; the selected read-only and Realtime scripts do not exercise those features, so this is not full production parity. Do not infer capacity from source-level tests.
- The HTTP scenario deliberately uses the current local day to avoid historical fact materialization; it is not a full write-path attendance simulation.
- The HTTP scenario still uses a shared manager session to isolate API concurrency from authentication hashing/session-creation load. Login capacity needs a separately approved synthetic-account test.
- The WebSocket script assigns a different manager to each VU to model independent active sockets. It does not itself prove 1000-user capacity; record per-shard connection counts and Worker/D1 metrics during an approved Staging run.
- No production endpoint, database, R2 bucket, secret, deployment, or configuration is changed by these scripts.
