# Recommended GitHub repository settings

These controls are repository settings, not source files. Review and enable them in **Settings** after the tooling pull request is merged. Availability depends on repository visibility and the GitHub plan.

## General

- Allow squash merges; disable merge commits if the team wants a linear history.
- Automatically delete head branches after pull requests are merged.
- Keep the default branch set to \`main\`.
- Disable force pushes and branch deletion on \`main\`.

## Rulesets / branch protection for \`main\`

- Require a pull request before merging.
- Require at least one approval from someone other than the author when a second maintainer is available.
- Dismiss stale approvals when new commits are pushed.
- Require these checks on every pull request: `Hadir Frontend CI / verify`, `Hadir Backend Check / check`, `CodeQL Security Analysis / Analyze JavaScript and TypeScript`, `Dependency Review / Review dependency changes`, `OSV Dependency Vulnerability Scan / scan-pr / osv-scan`, `Secret Scanning / Gitleaks secret scan`, `Trivy Security Scan / Vulnerability, secret and misconfiguration scan`, and `GitHub Actions Security Audit / Audit workflow security`.
- `Validate GitHub Actions Workflows / validate` is path-filtered and runs only when workflow files change; do not make it a global required check unless its trigger is changed to run on every pull request.
- Frontend and backend CI now run on every pull request so their check names are consistently available for branch protection.
- Require branches to be up to date before merging when practical.
- Require conversation resolution.
- Block force pushes and deletion.
- Do not require deployment or scheduled monitoring jobs as PR checks.

Avoid requiring a check name until that check has completed successfully at least once on the default branch.

## Actions security

- Set the default workflow token permission to **Read repository contents**.
- Require actions to be selected from an approved list where practical.
- Prefer actions pinned to immutable commit SHAs for high-assurance workflows; use Dependabot to keep pins updated.
- Do not expose production Cloudflare secrets to pull requests from forks.
- Keep deployment credentials scoped to deployment workflows and environments.
- Protect production deployment with required reviewers and environment protection rules where available.

## Repository security

Enable the dependency graph, Dependabot alerts, Dependabot security updates, secret scanning, and push protection where available. Enable private vulnerability reporting.

Review CodeQL and uploaded SARIF findings regularly. Treat Trivy and Gitleaks findings as actionable until triaged; do not add broad suppressions to make checks green.

## Production operations

- Keep production deployment separate from test and analysis workflows.
- Require a verified D1 backup before production schema changes.
- Use reviewed, forward-only migrations and document rollback/recovery procedures.
- Never run destructive reset or deletion tests against production.
- Keep employee information and authentication material out of issue reports and CI logs.
