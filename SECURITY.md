# Security Policy

## Supported versions

Security fixes are applied to the current production version and the current \`main\` branch. Older deployments may not receive fixes.

## Reporting a vulnerability

Please do not report exploitable vulnerabilities in public issues or pull requests.

Use [GitHub private vulnerability reporting](https://github.com/AbuNizar963/Hadir/security/advisories/new) when it is enabled in the repository's **Settings → Code security and analysis**. If the private reporting form is unavailable, do not publish the details in an issue; contact the repository owner privately through GitHub first. Include:

- A clear description and potential impact.
- Affected routes, components, or versions.
- Reproduction steps or a minimal proof of concept that does not access real employee data.
- Any suggested mitigation.

Do not include real passwords, access tokens, employee records, production database exports, or other personal data in a report.

## Response expectations

The maintainers will acknowledge a report as soon as reasonably possible, assess severity and reproducibility, and coordinate a fix and disclosure timeline with the reporter.

Please allow time for a fix before public disclosure. Good-faith security research must avoid service disruption, data modification, privacy violations, and access to accounts or data that do not belong to the researcher.

## Production safety

Never use destructive reset, deletion, or migration operations as a security test against production. Use isolated test data and verified backups for any authorized recovery exercise.
