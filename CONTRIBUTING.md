# Contributing to Hadir

Thank you for helping improve Hadir. Changes should be focused, reviewable, tested, and safe for production attendance data.

## Before opening a pull request

1. Open an issue or discussion for substantial changes.
2. Keep each pull request focused on one concern.
3. Explain user-visible behavior, risks, and any migration or deployment impact.
4. Never commit secrets, production data, personal employee information, or database exports.
5. Do not combine unrelated changes or reformat large parts of the codebase without a clear need.

## Local setup

Frontend (Bun is the repository's package manager):

\`\`\`bash
bun install --frozen-lockfile
bun run verify:routes
bun run typecheck
bun run lint
bun run build
\`\`\`

Backend:

\`\`\`bash
cd backend
npm ci
npm test
npm run check
\`\`\`

Run the checks relevant to the files you changed. GitHub Actions workflows remain the source of truth for required CI checks.

## Cloudflare and data safety

- Do not deploy directly to production from a local machine or bypass the repository's deployment workflow.
- Do not run destructive D1 reset, deletion, or migration commands against production as part of routine testing.
- Production D1 changes require a reviewed migration, a verified backup, and the approved deployment path.
- Use isolated local or staging data for tests.
- Do not log authentication tokens, passwords, session identifiers, employee data, or sensitive request bodies.
- Keep secrets in the approved GitHub/Cloudflare secret stores; never put them in source files or workflow output.

## Pull request checklist

- [ ] The change has a clear purpose and limited scope.
- [ ] Typecheck, lint, build, and relevant tests pass.
- [ ] Security and privacy implications were considered.
- [ ] API contracts and error handling are covered where applicable.
- [ ] Database changes are backward-compatible and use reviewed migrations.
- [ ] Documentation and operational notes are updated.
- [ ] No production data or secrets are included.

## Commit and review

Use clear commit messages that describe the change. Reviewers may request tests, smaller scope, security changes, or documentation before approval. Do not merge while required checks are pending or failing.
