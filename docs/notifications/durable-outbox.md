# Durable push notification outbox

## Delivery path

All notification producers persist the in-app notification and one `notification_outbox` row per currently registered `push_subscriptions` entry in one D1 batch. The in-app notification is therefore retained even when the recipient has no push subscription or VAPID delivery is not configured.

The Worker polls the outbox on its existing five-minute cron. Each invocation claims at most 25 rows by default (hard limit 50), sends at most five pushes concurrently, and assigns a ten-minute lease token. Each provider request has a 15-second timeout, so the full 50-row batch has a bounded network wait well below the lease window. A second scheduled invocation cannot claim a row while its lease is active. Expired processing leases become eligible again.

## Browser subscription registration

- `GET /api/push/public-key` returns the public VAPID key only when the Worker has all three VAPID settings.
- Authenticated `POST /api/push/subscription` stores or refreshes the caller's own browser subscription; a supplied user ID must match the authenticated session. An endpoint already owned by another user cannot be reassigned.
- Authenticated `DELETE /api/push/subscription` removes only the caller's own endpoint.
- Registration and delivery both enforce HTTPS endpoints from the supported browser push services (FCM, Mozilla, Apple, and Windows). Arbitrary hosts, private IPs, and deceptive lookalike domains are rejected to prevent the Worker from becoming an SSRF proxy.

The Flutter app continues to read in-app notifications through the existing API. Native Flutter background push (FCM/OneSignal) is not part of these PRs; it needs a separately selected provider and its project credentials/configuration.

## States and retry policy

- `pending`: waiting for its next delivery attempt.
- `processing`: leased by one scheduled invocation.
- `delivered`: push provider accepted the delivery.
- `dead_letter`: permanent failure or eight unsuccessful delivery attempts.

Network failures, request timeouts, HTTP 408/429, and HTTP 5xx are retried with exponential backoff beginning at one minute, up to 25% jitter (at most one minute), and a six-hour cap. When the push provider supplies `Retry-After`, the outbox waits at least that long, bounded to a maximum 24-hour delay. The eight-attempt limit makes the last retry's base delay 64 minutes before jitter. Missing VAPID configuration defers for 15 minutes without consuming an attempt. The push provider's `false` result (HTTP 404/410) is normalized to the expired-subscription path: the delivery is dead-lettered and the expired subscription is removed; the notification and delivery record remain.

Delivery is **at-least-once**, not exactly-once. A Worker crash after the push provider accepts a message but before D1 records `delivered` can cause a duplicate on lease recovery. The lease token prevents concurrent active claims but cannot make the external push provider and D1 one distributed transaction.

## Queue health metrics

The existing five-minute Worker poll logs both the per-run delivery counters and an aggregate queue-health snapshot when work is pending or a failure state exists. The snapshot contains pending/ready/retrying counts, active processing rows, expired leases, dead letters, and the age of the oldest pending/outstanding delivery. It contains no push endpoints or notification payloads. Comparing successive snapshots with the per-run delivered/retried counters allows arrival, backlog, and drain trends to be estimated before changing the 25-row default batch or five-worker concurrency; no throughput limit is raised by this instrumentation.

## Owner operations

The owner-only Workforce API exposes:
- `GET /api/notifications/outbox/summary` — counts by state.
- `GET /api/notifications/outbox/dead-letters` — latest 100 dead-letter records without push endpoint credentials or payload bodies.
- `POST /api/notifications/outbox/dead-letters/:id/retry` — replay a dead-letter record. For an expired subscription, replay targets the user's newest current subscription and fails closed if no replacement exists or a duplicate delivery row already exists.

Dead-letter and delivered rows are not automatically purged. No retention period is assumed; cleanup requires an approved product/legal retention policy.

## Deployment sequence

1. Configure the existing Worker VAPID secrets: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT`.
2. Apply the additive D1 migration `0047_durable_notification_outbox.sql` to the intended environment.
3. Deploy the Worker code that enqueues and drains the outbox.
4. Verify counts, one synthetic/approved test notification, successful delivery, retry behavior, and owner-only dead-letter access.

The migration must be applied before deploying code that writes to `notification_outbox`. No production migration or deployment is performed by these pull requests. The implementation uses the existing D1 database and five-minute cron; it does not provision a Cloudflare Queue.
