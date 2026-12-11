# Hadir Cloudflare deployment contract

## Production topology

- Frontend: Cloudflare Pages project `hadir`, production branch `main`.
- Frontend origin: `https://hadir-9rq.pages.dev`.
- API: Cloudflare Worker `hadir-api`.
- API origin: `https://hadir-api.abunizar963.workers.dev`.
- D1: `hadir` (production database).
- Worker entry point: `backend/src/attendance-challenge-gateway.ts`, as declared by `backend/wrangler.jsonc`.
- The Pages API Function proxies `/api/*` to the Worker. The browser must use the Pages same-origin API path in production.

The canonical public origins live in `shared/deployment-origins.mjs`. The frontend resolver, Pages proxy, and deployment/monitoring workflows import that file. CI also verifies that the Worker `APP_ORIGIN` matches the shared Pages origin.

## GitHub Actions secrets

Required repository secrets:

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN` (legacy transition fallback; see least-privilege tokens below)
- `JWT_SECRET`
- `OWNER_RECOVERY_CODE`
- `VAPID_PUBLIC_KEY`
- `VAPID_PRIVATE_KEY`
- `VAPID_SUBJECT`

`GEMINI_API_KEY` is optional and is managed as a Worker secret directly. The Cloudflare AI binding remains available without it.

Do not configure `OWNER_USERNAME` or `OWNER_PASSWORD` as Worker secrets. The current application stores the owner account in D1; these names are legacy and are not referenced by the current source. Before removing legacy values from a live Worker, confirm that no older active deployment still consumes them.

## Least-privilege Cloudflare tokens

The workflows accept dedicated secrets, falling back to the legacy shared token during transition:

- `CLOUDFLARE_WORKER_DEPLOY_TOKEN`: Worker deployment, required D1 access, and the R2 backup object operations used by the API deployment workflow.
- `CLOUDFLARE_PAGES_DEPLOY_TOKEN`: Pages project read/deploy permissions only.
- `CLOUDFLARE_D1_MIGRATION_TOKEN`: D1 migration permissions and the R2 backup object operations used by the migration workflow.
- `CLOUDFLARE_D1_BACKUP_TOKEN`: D1 read/export and R2 backup object permissions only.

Scope tokens to the Hadir account and the smallest supported resource scope. Do not grant DNS, Zone, User, or account-administration permissions to deployment tokens. Configure and test the dedicated secrets before removing the legacy `CLOUDFLARE_API_TOKEN`.

## Production deployment controls

- Cloudflare Pages is GitHub-connected and automatically deploys the production branch `main` after a merge. The `deploy-frontend.yml` workflow is a manual verification/alternate deployment path, not the only Pages deployment trigger.
- The API Worker deployment remains manual through `deploy-api.yml`; D1 migrations remain manual through the protected migration workflow.
- Workflow permissions are explicitly limited to `contents: read`; monitoring alone additionally receives `issues: write` to create/update a monitoring issue.
- Production D1 migrations require the explicit `hadir` target confirmation and a separate approval input.
- The migration workflow exports production D1 to the private EU R2 backup bucket, verifies the downloaded checksum, restores the dump into isolated SQLite, and runs integrity and foreign-key checks before applying migrations.
- The API deployment workflow validates the Worker bundle and D1 migration ledger before deployment, then verifies API health, compatibility, CORS, and bootstrap behavior.

## D1 migration policy

Never edit an applied migration. Add a new numbered migration under `backend/migrations/`. For index cleanup, the forward migration is `0051_remove_redundant_indexes.sql`; its manual rollback is under `backend/rollback/`. Production rollback is a separate controlled operation and must only follow a verified backup.

## Security boundaries

The Pages proxy rejects cross-origin browser requests before forwarding cookies to the Worker. It forwards the canonical Pages origin upstream and strips upstream CORS headers because the browser communicates with Pages itself.

Login and owner-recovery endpoints have application-level D1 rate limits. The current Pages project uses only a `pages.dev` hostname and the Worker uses `workers.dev`; there is no customer-owned proxied zone on which to attach zone-level WAF/custom rate-limiting rules. Add a custom domain and zone before treating zone-level WAF as available.

## Secret handling

Never print or commit secret values. Rotate a secret only with a coordinated rollout and a verified recovery path. Public VAPID configuration may be kept as Worker secrets for simplicity, although only the private VAPID key is cryptographically sensitive.
