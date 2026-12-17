## Summary

Describe the problem and the intended change.

## Change type

- [ ] Bug fix
- [ ] Feature
- [ ] Security
- [ ] Dependency update
- [ ] Documentation
- [ ] Operations / CI
- [ ] Maintenance / tooling

## Validation

- [ ] `bun run verify:routes` (when frontend routes or deployment behavior change)
- [ ] `bun run typecheck`
- [ ] `bun run lint`
- [ ] `bun run build`
- [ ] `cd backend && npm test && npm run check` (when backend code changes)
- [ ] Relevant tests pass
- [ ] GitHub Actions checks pass

## Security, privacy, and data safety

- [ ] No secrets, tokens, employee personal data, or production database exports are included.
- [ ] Authorization is enforced by the backend for sensitive operations.
- [ ] Logs and diagnostics do not expose credentials or personal data.
- [ ] API compatibility and error handling were considered.
- [ ] Database changes use reviewed, backward-compatible migrations.
- [ ] Production D1 data is not reset, deleted, or migrated as part of testing.
- [ ] No destructive production operation is required.

## Deployment and rollback

- [ ] Production impact and required configuration changes are documented.
- [ ] Backup and rollback steps are documented when operational data or schema is affected.
- [ ] Deployment and rollback implications are documented.
- [ ] Documentation is updated.

## Screenshots / logs

Add sanitized evidence when useful. Never include credentials or employee records.

## Reviewer notes

Mention compatibility risks, screenshots, API contract changes, and anything that needs special attention.
