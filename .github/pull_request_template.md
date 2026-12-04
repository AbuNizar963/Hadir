## Summary
<!-- Describe the problem and the intended change. -->

## Change type
- [ ] Bug fix
- [ ] Feature
- [ ] Security
- [ ] Dependency update
- [ ] Documentation
- [ ] Operations / CI

## Validation
- [ ] `bun run verify:routes` (when frontend routes or deployment behavior change)
- [ ] `bun run typecheck`
- [ ] `bun run lint`
- [ ] `bun run build`
- [ ] `cd backend && npm test && npm run check` (when backend code changes)
- [ ] Relevant GitHub Actions checks pass

## Security, privacy, and data safety
- [ ] No secrets, tokens, employee personal data, or production database exports are included.
- [ ] Authorization is enforced by the backend for sensitive operations.
- [ ] Logs and diagnostics do not expose credentials or personal data.
- [ ] Production D1 data is not reset, deleted, or migrated as part of testing.

## Deployment and rollback
- [ ] Production impact and required configuration changes are documented.
- [ ] Database changes use reviewed, backward-compatible migrations.
- [ ] Backup and rollback steps are documented when operational data or schema is affected.
- [ ] Documentation is updated.

## Reviewer notes
<!-- Mention compatibility risks, screenshots, API contract changes, and anything that needs special attention. -->
