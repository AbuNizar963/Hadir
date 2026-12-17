# Repository agent instructions

These instructions apply to every coding agent working in Hadir. Read the relevant skill in `.agents/skills/` before substantial work.

## Non-negotiable rules
- Inspect the existing implementation, tests, repository guidance, and recent history before editing.
- Preserve existing behavior unless the task explicitly requires a behavior change. Do not disable features, weaken validation, bypass authorization, or remove tests to make checks pass.
- Keep changes focused, readable, and reviewable. Never truncate files, compress code into one line, or perform unrelated formatting.
- Treat attendance records, employee information, credentials, sessions, and production data as sensitive.
- Never expose secrets or personal data in logs, tests, fixtures, screenshots, commits, or reports.
- Do not run destructive commands against production data. Database changes require reviewed migrations and a verified backup.
- Do not deploy, merge, force-push, or alter production configuration without explicit user approval.
- Do not claim a test, check, deployment, or fix succeeded unless its result was observed.

## Verification
Use the repository's package manager (Bun for the frontend). Run the narrowest relevant tests, then applicable project checks such as route/parity verification, typecheck, lint, build, and backend tests. Inspect GitHub Actions for the exact commit before reporting completion.

## Workflow
1. Reconnaissance and scope.
2. Root-cause analysis and a small implementation plan.
3. Minimal change with regression coverage.
4. Local verification and security review.
5. Diff review and evidence-based report.
6. Open a draft pull request when requested; never merge or deploy without approval.
