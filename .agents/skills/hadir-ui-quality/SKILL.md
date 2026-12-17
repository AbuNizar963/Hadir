---
name: hadir-ui-quality
description: Review and refine Hadir's responsive, accessible Arabic/RTL interfaces without changing product behavior or visual identity unintentionally. Use for layout, typography, tables, forms, mobile, and accessibility work.
---

# UI quality procedure

1. Inspect the existing design system, tokens, typography, component primitives, and neighboring screens.
2. Confirm the requested behavior and visual scope before changing layout or styling.
3. Check narrow mobile widths, tablet, and desktop; look for overflow, clipped controls, wrapping, and excessive whitespace.
4. For Arabic/RTL, verify direction, alignment, mixed Arabic/Latin text, numerals, dates, phone numbers, and bidirectional isolation where needed.
5. Use semantic headings, labels, table headers, accessible names, visible focus, keyboard navigation, and sufficient contrast.
6. Make dimensions content-aware; avoid fixed widths/heights that clip translated or dynamic content.
7. Preserve loading, empty, stale, success, and error states; ensure feedback is understandable and actionable.
8. Compare before/after screenshots or browser behavior when available; test representative user journeys.

## Guardrails
- Do not redesign the whole product for a localized issue.
- Do not use color alone to communicate state.
- Do not hide meaningful content from assistive technology.
- Do not claim visual verification without actually inspecting rendered output.

## Completion check
The changed screen works at mobile and desktop sizes, supports RTL and keyboard/screen readers, and preserves existing workflows.
