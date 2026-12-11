# Hadir on Cloudflare

The production application is hosted on Cloudflare Pages and uses a Cloudflare Worker + D1 database. GitHub Pages is not the production hosting platform.

## Production resources

- Pages project: `hadir`
- Pages production origin: `https://hadir-9rq.pages.dev`
- Pages production branch: `main`
- Worker: `hadir-api`
- Worker API origin: `https://hadir-api.abunizar963.workers.dev`
- D1 database: `hadir`
- D1 binding: `DB`
- Wrangler configuration: `backend/wrangler.jsonc`
- Worker entry point: `src/attendance-challenge-gateway.ts` (relative to `backend/`)

The canonical public origins are defined in `shared/deployment-origins.mjs`. Do not add separate copies of the production API URL to frontend source or workflows.

## GitHub Actions secrets

Required:

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN` (legacy shared token during the transition to dedicated least-privilege tokens)
- `JWT_SECRET`
- `OWNER_RECOVERY_CODE`
- `VAPID_PUBLIC_KEY`
- `VAPID_PRIVATE_KEY`
- `VAPID_SUBJECT`

Optional Worker secret:

- `GEMINI_API_KEY`

The current application does not consume `OWNER_USERNAME` or `OWNER_PASSWORD` Worker secrets. The owner account is stored in D1. Treat any such values already present on a deployed Worker as legacy until the active deployment has been checked; do not use them for bootstrap.

## Dedicated Cloudflare tokens

Create separate tokens and add these repository secrets:

- `CLOUDFLARE_WORKER_DEPLOY_TOKEN`
- `CLOUDFLARE_PAGES_DEPLOY_TOKEN`
- `CLOUDFLARE_D1_MIGRATION_TOKEN`
- `CLOUDFLARE_D1_BACKUP_TOKEN`

Grant only the product permissions each workflow needs, scoped to the Hadir account and specific resources wherever Cloudflare supports resource-level scope. The workflows retain a temporary fallback to `CLOUDFLARE_API_TOKEN`; remove the legacy secret only after each dedicated token has passed its corresponding workflow.

Do not grant DNS, Zone, User, or account-administration access to deployment tokens.

## Deployment order

1. Review and merge code through a pull request after CI passes.
2. Run the production D1 migration workflow only when a migration is pending, after reviewing its SQL and verified backup step.
3. Run the API deployment workflow when a backend deployment is required.
4. Run the Pages deployment workflow after API compatibility checks pass.
5. Verify the production monitoring workflow and application behavior.

Merging to `main` automatically triggers the connected Cloudflare Pages production deployment. The API Worker deployment remains manual through its workflow, and production D1 migrations remain separately gated and manual.

## Data safety

D1 is authoritative for employees, attendance, requests, audit records, settings, and locations. Publishing a new frontend build does not reset D1. Never use a destructive reset as a repair strategy. Use numbered migrations, verified backups, and isolated restore tests.
