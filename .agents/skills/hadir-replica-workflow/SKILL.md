---
name: hadir-replica-workflow
description: Analyze a reference application's observable screens and journeys, then reproduce approved UX patterns in Hadir with its own design system and implementation. Use for reference-driven UI work or parity analysis.
---

# Reference-driven replication workflow

1. Confirm the reference URL, access constraints, target journeys, and which screens are in scope.
2. Recon the existing Hadir implementation before comparing it with the reference.
3. Inspect only publicly accessible or user-authorized reference material. Do not bypass authentication, access controls, paywalls, or anti-bot protections.
4. Build a screen inventory and journey map: navigation, states, responsive behavior, forms, validation, feedback, and edge cases.
5. Record observable design properties: hierarchy, spacing, typography, color roles, density, motion, and component behavior.
6. Separate functional parity from visual similarity. Map each reference behavior to a Hadir route/component and note gaps.
7. Propose a small implementation plan and obtain approval for material scope or visual identity changes.
8. Implement using Hadir's own code, assets, and design tokens. Recreate general interaction patterns, not proprietary source code, logos, copy, or protected assets.
9. Compare the rendered result against the agreed reference at equivalent viewport sizes.
10. Run accessibility, RTL/mobile, regression, and relevant E2E checks; document remaining differences.

## Guardrails
- Never copy proprietary source code, credentials, private data, or protected brand assets.
- Do not invent unseen states or claim pixel parity without visual evidence.
- Preserve Hadir's existing workflows and visual identity unless a redesign is explicitly approved.

## Completion check
Deliver a screen/flow parity matrix, implementation evidence, screenshots when available, test results, and a list of intentional differences.
