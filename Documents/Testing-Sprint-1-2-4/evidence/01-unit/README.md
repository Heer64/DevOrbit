# Evidence for Document 1 – Unit and white-box testing (Sprints 1, 2, 4)

These are the raw outputs of the test runs described in `01-unit-whitebox-testing.pdf`, saved from my
terminal (PowerShell `Tee-Object`) on 29 November 2026. They are the same runs as the screenshots in the PDF.

The only changes to the files are cosmetic: terminal colour codes were removed, and `✔` / `ℹ` symbols that
Windows PowerShell had garbled (they showed up as `Γ£ö`) were turned back into the original characters. No test
result or number was changed. Failed runs are kept on purpose: they show the work as it happened, and every
failure listed here was fixed before the final runs, which pass completely.

| File | What it is | Result |
|---|---|---|
| `final-backend-coverage.txt` | **Backend final run**, `npm run test:coverage:check`, all three sprints | 1,376 tests, 0 failed; 100 % lines, branches and functions (line 1418 `pass 1376`, line 1484 `all files`) |
| `final-frontend-coverage-check.txt` | **Frontend final run**, `npm run test:coverage:check` | 117 files, 1,077 tests passed; 100 % statements, branches, functions and lines (lines 494 and 506) |
| `final-backend-lcov.info`, `final-frontend-lcov.info` | Machine-readable coverage of the final runs | backend 7,775 lines, 2,599 branches, 417 functions; frontend 1,722 / 2,199 / 563 – all covered |
| `per-sprint/backend-sprint1.txt`, `-sprint2.txt`, `-sprint4.txt` | **Backend per-sprint runs**, `node scripts/coverage.js --check --sprint=N` | report only 11, 11 and 28 files, each 100 %. Sprint 2 run: 1 failure, the Sprint 6 NFR-1a speed test slowed by coverage (lines 1434–1438) |
| `per-sprint/backend-lcov-sprint1/2/4.info` | Coverage data of those runs | the "final" columns of the backend tables in Sections 5–7 |
| `per-sprint/frontend-sprint1.txt`, `-sprint2.txt`, `-sprint4.txt` | **Frontend per-sprint runs**, `COVERAGE_SPRINT=N` + `npm run test:coverage:check` | 1,077 passed; only 8, 11 and 10 files reported, each 100 % |
| `per-sprint/frontend-lcov-sprint1/2/4.info` | Coverage data of those runs (the per-sprint HTML reports are built from it) | the "final" columns of the frontend tables |
| `per-sprint/nfr1a-normal-run.txt` | `node --test test/trending.test.js`, without coverage | 11 of 11 passed, NFR-1a included |
| `repeat-runs/repeat-run-1-backend.txt` | Full backend run repeated (before the race fix) | 1,374 passed, 100 % |
| `repeat-runs/repeat-run-2-backend.txt` | Same, again | 1,374 passed, but `lib/channels.js` at 88.37 % → check failed at 99.94 % lines (the luck-dependent coverage fixed with 2 new tests) |
| `repeat-runs/repeat-run-3-backend.txt` | Same, again | 1 failure: the NFR-1a speed test, slowed by coverage; coverage 100 % |
| `repeat-runs/repeat-run-frontend.txt` | Full frontend run made at the same time | 1,077 passed, 100 % |
| `run7-backend-coverage.txt`, `run7-backend-lcov.info` | Backend run 7, the final run before the race fix | 1,374 tests, 0 failed; 100 % |
| `run3-backend-coverage.txt` | Backend run 3 (after the Sprint 1 and 2 white-box tests) | 1,261 tests, 0 failed; 98.88 % lines, 91.91 % branches |
| `run4-backend-coverage.txt` | Backend run 4 (first Sprint 4 batch) | 1,333 tests, 2 failed – one test was wrong (`.put` helper), the other found defect **D-S4-2** |
| `run5-backend-coverage.txt` | Backend run 5 (Sprint 4 tests fixed) | 1,334 tests, 1 failed – the Sprint 6 NFR-1a speed test, slowed by coverage; 99.97 % lines, 97.13 % branches |
| `run6-backend-coverage.txt` | Backend run 6 (last gap batch) | 1,372 tests, 0 failed; 100 % lines and functions, 99.92 % branches |
| `run3-frontend-coverage.txt` | Frontend run 3 | 990 tests passed; 98.67 % lines |
| `run5-frontend-coverage.txt` | Frontend run 5 | 1,052 tests passed; 100 % lines, 98.05 % branches |
| `run6-frontend-coverage.txt` | Frontend run 6 | 1 of 1,077 failed – a timing mistake in a test (fixed: it now waits for the callback) |
| `run7-frontend-coverage.txt` | Frontend run 7 (`npm run test:coverage`, just before the final check) | 1,077 tests passed; 100 % everywhere |
| `sprint2-backend-whitebox-tests.txt` | First run of the new Sprint 2 backend white-box file on its own | 31 tests, 0 failed |
| `sprint2-frontend-whitebox-tests.txt` | First run of the new Sprint 2 frontend white-box files | 204 passed, 3 failed – mistakes in my tests (wrong helper argument in MilestonesPanel, waiting inside `act()` in ChatPanel), fixed in the next version |
| `sprint4-backend-whitebox-tests.txt` | First run of the new Sprint 4 backend white-box files | 70 passed, 2 failed – a wrong request helper in my test, and the download test that found defect **D-S4-2** |
| `sprint4-frontend-whitebox-tests.txt` | First run of the new Sprint 4 frontend white-box files | 61 passed, 1 failed – my DocsPanel test matched the text "Setup" twice; fixed to look inside the page row |
| `run1-backend-lcov.info`, `run1-frontend-lcov.info` | Machine-readable coverage before my white-box tests | the "before" columns of the per-sprint tables |
| `run6-backend-lcov.info` | Machine-readable coverage of backend run 6 | 2 branches still open |

`lcov.info` files can be opened in any lcov viewer (for example the VS Code "Coverage Gutters" extension, or
`genhtml run1-backend-lcov.info -o html`) to see every covered and missed line.
