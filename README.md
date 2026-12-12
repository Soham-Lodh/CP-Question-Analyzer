# Problem Statement -3 
## 3. Integrated CP Problem Design, Difficulty Calibration and Editorial Auditor

# Pulsecheck — Competitive Programming Problem Auditor

Pulsecheck is a privacy-conscious review workspace for problem setters. It accepts a problem statement, optional intended algorithm/editorial/reference solution, and a CSV/XLSX test matrix. The file is parsed locally in the FastAPI request, normalized into typed test cases, then optionally sent to OnlineCompiler.io for remote execution and Groq for structured audit modules.

There is no database, Redis, authentication, server-side report history, persistent cache, local execution of submitted code, or frontend secret. The report lives in the browser until the user downloads it.

Live URL: https://cp-question-analytics.vercel.app

## Run locally

Requirements: Python 3.11+ and Node 18+.

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend\requirements.txt

uvicorn app.main:app --app-dir backend --reload --port 8000
```

In another terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. Without provider keys, parsing and deterministic report assembly still work; reference execution and Groq modules are shown as unavailable/skipped instead of being fabricated.

## Environment

Configuration is intentionally split by runtime:

- `backend/.env` contains the only secrets (`GROQ_API_KEYS` and `ONLINECOMPILER_API_KEY`), quota groups, `ALLOWED_ORIGINS`, `FRONTEND_URL`, provider URLs and bounded runtime limits. `GROQ_API_KEYS` is comma-separated and must contain independently authorised credentials; configure quota groups outside the UI and never use rotation to evade provider limits.
- `frontend/.env` contains only public browser configuration, currently `VITE_API_BASE` and `VITE_APP_NAME`. Vite exposes `VITE_*` values to the browser, so provider keys must never be placed there.

The backend loads `backend/.env` automatically through `python-dotenv`. Set `ALLOWED_ORIGINS` to the exact deployed frontend origin(s), comma-separated, for example `https://auditor.example.com,https://www.auditor.example.com`. `FRONTEND_URL` documents the primary UI origin and can be used by deployment tooling.

The OnlineCompiler adapter discovers and validates the native compiler catalog, uses `/api/run-tests/` with raw `Authorization`, weighted in-memory reservations, bounded retries for 429/503, local comparison, and immutable test IDs. It never runs user code in the FastAPI process. Standard I/O is supported for all four languages. Function mode uses deterministic wrappers for Python typed JSON and bounded scalar signatures in C, C++, and Java; unsupported signatures are rejected. The provider may retain runs under its own policy; the app makes no deletion promise.

## Test

```powershell
pytest -q backend/tests
cd frontend
npm run build
```

The backend tests are provider-free. A live four-language smoke run is intentionally opt-in and requires valid provider keys; it is not claimed by this repository without running it.

## Scope and limitations

Similarity retrieval is disclosed as unavailable until a permitted local JSONL corpus is added. Nested-array and custom-checker function contracts remain explicitly unsupported unless a deterministic wrapper/checker contract is supplied. The Groq scheduler uses process-local group reservations, rolling RPM/TPM and daily budgets; it does not provide cross-process quota coordination. Production deployment should add a reverse-proxy/WAF, HTTPS, CSP and provider-specific quota telemetry.
