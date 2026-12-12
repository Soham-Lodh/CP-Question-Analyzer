# C01–C20 traceability

This repository is an intentionally database-free first implementation. Provider-backed checks return explicit skipped or incomplete states when credentials are not configured.

| ID | Implementation | Verification |
|---|---|---|
| C01 | `frontend/src/App.jsx`, `backend/app/schemas.py` | UI flow and API schema |
| C02 | `backend/app/review.py::_deterministic_statement_checks`, Groq module | parser/API tests |
| C03–C04 | `backend/app/review.py::_difficulty` | report rendering |
| C05 | difficulty tags and Groq algorithm module | report module status |
| C06, C11 | `backend/app/execution.py` + OnlineCompiler adapter | mocked adapter contract; live requires key |
| C07 | Groq sample module + deterministic case evidence | report findings |
| C08 | `backend/app/schemas.py` constraint contract | schema validation |
| C09–C10 | constraints, time/memory fields, execution evidence | report constraints/tests |
| C12 | Groq editorial module | module status |
| C13 | coverage/improvement output | report rendering |
| C14 | category and duplicate-input coverage audit | report coverage |
| C15 | independent alternative module | module status |
| C16–C18 | deterministic reconciliation/verdict policy | `test_api.py` smoke coverage |
| C19 | `Evidence`, evidence references and execution IDs | report schema |
| C20 | finding recommendations and improvements | findings UI |

The frontend disables “generate more test cases” by design: the requested v2 contract permits diagnostics only inside bounded backend review work and has no generation endpoint.
