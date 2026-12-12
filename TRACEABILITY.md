# Pulsecheck C01–C20 completion ledger

Verification is split between provider-free automated tests, the supplied manual fixture suite, bounded live provider calls, and one browser run. “Partial” means the application reports the limitation instead of claiming a pass.

| ID | Source implementation | Automated verification | Executed result | Live/browser evidence |
|---|---|---|---|---|
| C01 | `frontend/src/App.jsx`, `backend/app/schemas.py`, `backend/app/main.py` | API validation and preview tests | PASS | Browser form, upload and review flow completed |
| C02 | `ReviewService._deterministic_checks`, Groq statement module | `test_review_contract.py` | PASS | Live statement module completed |
| C03 | `ReviewService._difficulty` | `test_review_contract.py` | PASS | Live report included range and target platform |
| C04 | Difficulty rubric in `review.py` | `test_review_contract.py` | PASS | Live report included discovery/proof/implementation/edge rubric |
| C05 | Bounded algorithm Groq module and complexity signal | `test_review_contract.py` | PASS | Live algorithm module completed |
| C06 | `CompilerAdapter`, `ExecutionEvidence`, local comparator | `test_execution_contract.py`, comparator tests | PASS | Correct and wrong expected-output runs verified |
| C07 | Sample module receives bounded input/expected/actual evidence | `test_review_contract.py` | PASS | Live sample module completed |
| C08 | Constraint bounds and input validation in `review.py`/`schemas.py` | review and parser tests | PASS | Automated outside-domain case produced a confirmed finding |
| C09 | Claimed-vs-static complexity signal and execution timings | `test_review_contract.py` | PASS | 100-case execution evidence recorded; timings provider-backed |
| C10 | Execution memory evidence and report constraints | execution contract tests | PASS | Provider memory fields preserved; no fabricated metrics |
| C11 | Catalog discovery, four compiler IDs, CE/RE/TLE/MLE/WA mapping | `test_execution_contract.py` | PASS | C/C++/Java/Python standard I/O smoke passed; wrong expected mapped WA |
| C12 | Editorial Groq module and partial module states | review contract tests | PASS | Live small review completed; large review reported editorial provider failure |
| C13 | Duplicate/conflict and coverage checks | parser/review tests | PASS | Duplicate/conflict fixture paths verified |
| C14 | Coverage categories, duplicate count, execution status counts | review contract tests | PASS | 100 supplied cases reported with 100 passed executions |
| C15 | Independent alternative Groq module | review contract tests | PASS | Live alternative module completed |
| C16 | Reconciliation and deterministic execution precedence | execution/review tests | PASS | Provider timeout/compile/runtime statuses override matching stdout |
| C17 | Typed `Report`, partial module/limitation reporting | review contract tests | PASS | 100-case live report was partial and `REVIEW_INCOMPLETE`, not fabricated |
| C18 | `_verdict` precedence in `review.py` | review contract tests | PASS | Wrong expected outputs produced confirmed critical findings in live review |
| C19 | Immutable evidence IDs and reference filtering | review pipeline + schema tests | PASS | Browser report rendered evidence-backed findings without console errors |
| C20 | Finding recommendations and tailored improvements | review pipeline/UI | PASS | Live/browser report showed recommendations and Improvements tab |

## Executed verification summary

- Backend: `19 passed` via `backend\.venv\Scripts\python.exe -m pytest -q backend/tests`.
- Frontend: `2 passed` via `npm test`; production build passed via `npm run build` using Vite 8.4.2.
- Supplied fixture matrix: Q01 CSV/XLSX accepted; Q01 100 accepted; Q01 101 returned 100 accepted plus one row error; malformed encoding, fake XLSX, duplicate IDs, duplicate JSON keys, malformed JSON, deep JSON, formula, long-cell and long-ID cases were rejected or row-errored without provider calls.
- Live catalog/limits/usage/OpenAPI: OnlineCompiler `/api/limits/`, `/api/usage/`, `/api/compilers/`, and `/openapi.json` returned verified responses. Final catalog selected `python-3.14`, `g++-15`, `gcc-15`, and `openjdk-25`.
- Live standard I/O: one correct case passed in all four languages; one wrong expected-output case produced `wrong_answer` in all four languages.
- Live function mode: bounded scalar addition wrapper passed in Python, C++, C and Java; the supplied Python typed two-sum function fixture passed all six cases.
- Live 100-case review: all 100 executions passed and progress reached 100/100. Five AI modules completed; one editorial call failed under provider availability, so the report correctly returned `REVIEW_INCOMPLETE`/partial.
- Browser: Q01 upload preview showed 5/5; review reached 6/6 modules, rendered report tabs, and captured zero browser console errors.

## Known limits

Similarity is unavailable without a permitted local corpus and is disclosed as such. Function wrappers reject nested arrays and non-scalar C/C++/Java signatures rather than guessing serialization. Quota state is process-local; deployment across multiple workers needs upstream admission and explicit quota partitioning. These are reported limitations, not hidden passes.
