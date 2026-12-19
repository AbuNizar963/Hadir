# Visual baseline capture

1. Install Playwright outside the project (it is not a runtime dependency):

   ```bash
   npm i -D playwright && npx playwright install chromium
   ```

2. Build and serve the app with a same-origin API base so requests can be mocked:

   ```bash
   VITE_BASE_PATH=/ VITE_API_URL=http://127.0.0.1:4173 npm run build
   npx vite preview --port 4173 --strictPort &
   ```

3. Capture:

   ```bash
   OUT_DIR=/tmp/baseline node scripts/visual-baseline/capture.mjs
   ```

The script mocks every `/api/**` call with deterministic fixtures and never contacts production.
It writes the full-page daily report, the `<main>` element, a PDF, and the enterprise ledger page.

To compare two runs, use the snippet in `docs/enterprise-attendance/BASELINE.md`.
