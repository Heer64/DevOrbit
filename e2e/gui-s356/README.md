# DevOrbit Sprints 3/5/6 — Selenium/Cypress GUI smoke tests

These are **independent Selenium WebDriver + Mocha** and **Cypress** suites, not renamed Playwright tests.
They test a reliable public, unauthenticated subset: Sprint 5 Discover and Sprint 6 password reset. Sprint 3 logged-in GUI journeys remain covered by Playwright and must not be claimed as covered by these public-only smoke tests.

## One-time setup
From `e2e/gui-s356`: `npm install`. This creates lockfile only in this folder, separate from the app's package manifests.
Install Chrome (for Selenium and Cypress) and, optionally, Edge and Firefox.

## Start test app in separate terminals
From `DevOrbit/e2e`: `node start-backend.js` (in-memory MongoDB, never use real data).
From `DevOrbit/frontend`, run `npm run build` with `VITE_API_URL=http://localhost:5000/api`, then `npm run preview -- --port 5173 --strictPort`.
PowerShell equivalent: `$env:VITE_API_URL='http://localhost:5000/api'; npm run build; npm run preview -- --port 5173 --strictPort`

## Run tests (from e2e/gui-s356)
- `npm run selenium:chrome`
- `npm run selenium:edge` (Edge installed)
- `npm run selenium:firefox` (Firefox installed)
- `npm run cypress:chrome`
- `npm run cypress:edge` (Edge installed)

Selenium screenshots: `evidence/selenium/<browser>/`. Cypress screenshots/videos: `evidence/cypress/`.
Record only actual passed browser runs. Do not claim Safari unless tested on Safari; Playwright WebKit is not Safari itself.
