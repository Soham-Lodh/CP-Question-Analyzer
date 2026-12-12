from __future__ import annotations

import asyncio
import hashlib
import json
from typing import Any

import httpx

from .comparator import compare_output
from .config import Settings
from .schemas import ExecutionEvidence, ReferenceSolution, TestCase


# These are the four current language IDs documented by OnlineCompiler.io.
# They are kept in one allowlist so a deployment can update them after checking
# GET /api/compilers/ rather than accepting arbitrary provider input.
LANGUAGE_IDS = {"python": "python-3.14", "cpp": "g++-15", "c": "gcc-15", "java": "openjdk-25"}


class CompilerAdapter:
    def __init__(self, settings: Settings, client: httpx.AsyncClient):
        self.settings = settings
        self.client = client

    async def run(self, solution: ReferenceSolution, cases: list[TestCase], policy: str, time_limit_ms: int | None, memory_limit_mb: int | None) -> list[ExecutionEvidence]:
        if not self.settings.onlinecompiler_api_key:
            return [ExecutionEvidence(test_id=case.id, status="unavailable", expected=self._expected_text(case.expected), error="OnlineCompiler API key is not configured") for case in cases]
        compiler = LANGUAGE_IDS.get(solution.language)
        if not compiler:
            return [ExecutionEvidence(test_id=case.id, status="skipped", expected=self._expected_text(case.expected), error="unsupported language") for case in cases]
        results: list[ExecutionEvidence] = []
        batch_size = max(1, min(self.settings.compiler_batch_size, 32))
        for start in range(0, len(cases), batch_size):
            batch = cases[start : start + batch_size]
            try:
                payload = {
                    "compiler": compiler,
                    "code": solution.source,
                    "tests": [{"input": self._stdin(case.input), "expected_output": self._expected_text(case.expected), "hidden": False} for case in batch],
                    "checker": "tokens" if policy == "tokens" else None,
                    "scoring": "percent",
                    "stop_on_failure": False,
                    "async": False,
                    "time_limit": max(1, round((time_limit_ms or 2000) / 1000)),
                    "memory_limit": memory_limit_mb or 128,
                }
                payload = {k: v for k, v in payload.items() if v is not None}
                response = await self._request("/api/run-tests/", payload)
                entries = response.get("tests") or response.get("results") or response.get("test_results")
                if not isinstance(entries, list):
                    raise ValueError("provider response did not include an ordered test result list")
                for index, case in enumerate(batch):
                    if index >= len(entries):
                        results.append(ExecutionEvidence(test_id=case.id, status="inconclusive", expected=self._expected_text(case.expected), error="provider returned an incomplete batch"))
                        continue
                    results.append(self._evidence(case, entries[index], policy))
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                results.extend(ExecutionEvidence(test_id=case.id, status="inconclusive", expected=self._expected_text(case.expected), error=str(exc)) for case in batch)
        return results

    async def _request(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        key = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
        headers = {"Authorization": self.settings.onlinecompiler_api_key, "Content-Type": "application/json", "Idempotency-Key": key}
        for attempt in range(3):
            response = await self.client.post(f"{self.settings.onlinecompiler_base_url}{path}", json=payload, headers=headers, timeout=httpx.Timeout(70.0, connect=5.0))
            if response.status_code in (429, 503) and attempt < 2:
                retry_after = response.headers.get("Retry-After", "1")
                try:
                    delay = min(10.0, max(0.2, float(retry_after)))
                except ValueError:
                    delay = 1.0
                await asyncio.sleep(delay)
                continue
            response.raise_for_status()
            return response.json()
        raise RuntimeError("compiler provider remained unavailable after bounded retries")

    @staticmethod
    def _stdin(value: Any) -> str:
        if isinstance(value, str):
            return value
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))

    @staticmethod
    def _expected_text(value: Any) -> str:
        return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, separators=(",", ":"))

    def _evidence(self, case: TestCase, item: dict[str, Any], policy: str) -> ExecutionEvidence:
        actual = item.get("output") if item.get("output") is not None else item.get("stdout")
        error = item.get("error") or item.get("stderr")
        status = str(item.get("status") or item.get("verdict") or "").lower()
        provider_status = status or None
        if error and not actual:
            mapped = "compile_error" if "compile" in status else "runtime_error"
            return ExecutionEvidence(test_id=case.id, status=mapped, expected=self._expected_text(case.expected), error=str(error), provider_status=provider_status)
        if item.get("truncated"):
            return ExecutionEvidence(test_id=case.id, status="inconclusive", expected=self._expected_text(case.expected), actual=str(actual or ""), error="provider truncated the output", provider_status=provider_status)
        matched, reason = compare_output(case.expected, str(actual or ""), policy)
        return ExecutionEvidence(test_id=case.id, status="passed" if matched else "wrong_answer", expected=self._expected_text(case.expected), actual=str(actual or ""), error=None if matched else reason, runtime_ms=self._number(item.get("time"), 1000), memory_kb=self._number(item.get("memory"), 1), provider_status=provider_status)

    @staticmethod
    def _number(value: Any, multiplier: float) -> float | None:
        try:
            return float(value) * multiplier if value is not None else None
        except (TypeError, ValueError):
            return None
