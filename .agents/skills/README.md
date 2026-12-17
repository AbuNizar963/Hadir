# Hadir Agent Skills

This directory contains repository-specific, model-agnostic Agent Skills. Each skill is a focused procedure; load only the skills relevant to the current task.

## Skills
- `hadir-recon`: map the codebase and trace a feature before changing it.
- `hadir-architecture`: assess boundaries, data flow, and safe design options.
- `hadir-debugging`: diagnose failures from evidence and fix root causes.
- `hadir-react-typescript`: implement maintainable React and TypeScript changes.
- `hadir-ui-quality`: improve responsive, accessible, Arabic/RTL interfaces.
- `hadir-testing`: build reliable unit, integration, and browser tests.
- `hadir-security-review`: review authorization, privacy, data handling, and supply chain.
- `hadir-code-review`: perform a severity-ranked, evidence-based review.
- `hadir-replica-workflow`: inspect a reference product and reproduce its observable UX without copying proprietary assets or code.

All skills require a verification step and prohibit unapproved production changes. These are guidance files; they do not install software or execute themselves. Compatible coding agents can load them as instructions.
