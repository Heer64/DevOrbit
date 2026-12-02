# Sprint 3/5/6 Non-functional evidence baseline
Run: `cd e2e; npx playwright test tests/s356-nfr.spec.js --reporter=list`
This auto-starts the isolated in-memory MongoDB and frontend using the existing e2e/playwright.config.js.
Observations: anonymous access control, missing security headers, local page timing, 375/390px overflow, basic accessible names. These are *probes*, not a full security penetration test, load test or axe-core WCAG audit. Logs prefixed `[S356-NFR]` can be copied to the NFR report. Avoid using the results to claim NFR requirements not measured.
