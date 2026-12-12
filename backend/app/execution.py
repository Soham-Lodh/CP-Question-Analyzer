from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import re
import time
from collections.abc import Awaitable, Callable
from typing import Any

import httpx

from .comparator import compare_output
from .config import Settings
from .quotas import CompilerQuota, QuotaUnavailable
from .schemas import ExecutionEvidence, FunctionParameter, ReferenceSolution, TestCase


# Verified against the OnlineCompiler catalog used by the configured deployment.
# The adapter still exposes discover_compilers() so a deployment can validate
# catalog drift before accepting traffic; arbitrary compiler IDs are never user input.
LANGUAGE_IDS = {"python": "python-3.14", "cpp": "g++-15", "c": "gcc-15", "java": "openjdk-25"}
SUPPORTED_FUNCTION_TYPES = {"int", "integer", "long", "long long", "float", "double", "bool", "boolean", "string", "str"}


ProgressCallback = Callable[[int, int, str], Awaitable[None]]


class CompilerAdapter:
    def __init__(self, settings: Settings, client: httpx.AsyncClient):
        self.settings = settings
        self.client = client
        self.quota = CompilerQuota(
            per_minute=settings.compiler_runs_per_minute,
            pending_limit=settings.compiler_pending_limit,
            monthly_limit=settings.compiler_monthly_limit,
            running_limit=settings.max_exec_inflight,
        )
        self._catalog: dict[str, str] = dict(LANGUAGE_IDS)
        self.provider_limits: dict[str, Any] | None = None
        self.provider_usage: dict[str, Any] | None = None

    async def discover_compilers(self) -> dict[str, str]:
        if not self.settings.onlinecompiler_api_key:
            return dict(self._catalog)
        try:
            response = await self.client.get(
                f"{self.settings.onlinecompiler_base_url}/api/compilers/",
                headers={"Authorization": self.settings.onlinecompiler_api_key},
                timeout=httpx.Timeout(10, connect=3),
            )
            response.raise_for_status()
            payload = response.json()
            # Catalog response shapes vary between documented deployments; only
            # accept explicit known language/id pairs, never arbitrary user data.
            items = payload if isinstance(payload, list) else payload.get("compilers", []) if isinstance(payload, dict) else []
            discovered: dict[str, str] = {}
            for item in items:
                if not isinstance(item, dict):
                    continue
                language = str(item.get("language") or item.get("name") or "").lower()
                identifier = str(item.get("id") or item.get("compiler") or "")
                if "(tests)" in language or not identifier:
                    continue
                if language.startswith("python "):
                    discovered.setdefault("python", identifier)
                    if identifier == LANGUAGE_IDS["python"]:
                        discovered["python"] = identifier
                elif language.startswith("c++"):
                    discovered.setdefault("cpp", identifier)
                    if identifier == LANGUAGE_IDS["cpp"]:
                        discovered["cpp"] = identifier
                elif language.startswith("c ("):
                    discovered.setdefault("c", identifier)
                    if identifier == LANGUAGE_IDS["c"]:
                        discovered["c"] = identifier
                elif language.startswith("java "):
                    discovered.setdefault("java", identifier)
                    if identifier == LANGUAGE_IDS["java"]:
                        discovered["java"] = identifier
            if discovered:
                self._catalog.update(discovered)
        except Exception:
            # Existing verified IDs remain the conservative fallback; readiness
            # and execution evidence disclose provider failures per review.
            pass
        return dict(self._catalog)

    async def refresh_provider_limits(self) -> dict[str, Any]:
        """Read documented limits and usage without returning secrets or content."""
        result: dict[str, Any] = {"limits_status": "unverified", "usage_status": "unverified"}
        if not self.settings.onlinecompiler_api_key:
            return result
        headers = {"Authorization": self.settings.onlinecompiler_api_key}
        for path, key in (("/api/limits/", "limits"), ("/api/usage/", "usage")):
            try:
                response = await self.client.get(f"{self.settings.onlinecompiler_base_url}{path}", headers=headers, timeout=httpx.Timeout(10, connect=3))
                response.raise_for_status()
                payload = response.json()
                if isinstance(payload, dict):
                    result[f"{key}_status"] = "verified"
                    result[key] = payload
            except Exception:
                result[f"{key}_status"] = "unavailable"
        self.provider_limits = result.get("limits") if isinstance(result.get("limits"), dict) else None
        self.provider_usage = result.get("usage") if isinstance(result.get("usage"), dict) else None
        return {"limits_status": result["limits_status"], "usage_status": result["usage_status"]}

    async def run(
        self,
        solution: ReferenceSolution,
        cases: list[TestCase],
        policy: str,
        time_limit_ms: int | None,
        memory_limit_mb: int | None,
        progress: ProgressCallback | None = None,
        deadline: float | None = None,
    ) -> list[ExecutionEvidence]:
        if len(cases) > self.settings.max_executions_per_review:
            allowed = cases[: self.settings.max_executions_per_review]
            skipped = cases[self.settings.max_executions_per_review :]
        else:
            allowed, skipped = cases, []
        if not self.settings.onlinecompiler_api_key:
            return [self._unavailable(case, "OnlineCompiler API key is not configured") for case in cases]
        compiler = self._catalog.get(solution.language)
        if not compiler:
            return [self._unavailable(case, "unsupported language") for case in cases]
        try:
            code = self._prepare_code(solution)
        except ValueError as exc:
            return [ExecutionEvidence(test_id=case.id, status="skipped", input=self._stdin(case.input), expected=self._expected_text(case.expected), error=str(exc), provider_status="unsupported_signature") for case in cases]
        results: list[ExecutionEvidence] = []
        batch_size = max(1, min(self.settings.compiler_batch_size, 32))
        for start in range(0, len(allowed), batch_size):
            if deadline is not None and time.monotonic() >= deadline:
                results.extend(self._inconclusive(case, "review deadline reached") for case in allowed[start:])
                break
            batch = allowed[start : start + batch_size]
            try:
                await self.quota.acquire(len(batch), max(0.1, (deadline - time.monotonic()) if deadline else self.settings.max_review_seconds))
            except QuotaUnavailable as exc:
                results.extend(self._inconclusive(case, str(exc)) for case in batch)
                continue
            try:
                payload = {
                    "compiler": compiler,
                    "code": code,
                    "tests": [{"input": self._stdin(case.input, solution.style, [self._parameter(item) for item in solution.parameters], solution.language), "expected_output": self._expected_text(case.expected), "hidden": False} for case in batch],
                    "checker": "tokens" if policy == "tokens" else None,
                    "scoring": "percent",
                    "stop_on_failure": False,
                    "async": False,
                    "time_limit": max(1, round((time_limit_ms or 2000) / 1000)),
                    "memory_limit": memory_limit_mb or 128,
                }
                payload = {key: value for key, value in payload.items() if value is not None}
                response = await self._request("/api/run-tests/", payload, deadline=deadline)
                entries = response.get("tests") or response.get("results") or response.get("test_results")
                if not isinstance(entries, list) or len(entries) != len(batch):
                    raise ValueError("provider returned an incomplete or extra batch result list")
                for index, case in enumerate(batch):
                    results.append(self._evidence(case, entries[index], policy, solution.style))
                    if progress is not None:
                        await progress(len(results), len(cases), "remote test result recorded")
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                results.extend(self._inconclusive(case, self._safe_error(exc)) for case in batch)
            finally:
                await self.quota.release(len(batch))
        results.extend(ExecutionEvidence(test_id=case.id, status="skipped", input=self._stdin(case.input, solution.style), expected=self._expected_text(case.expected), error="execution budget exhausted", provider_status="skipped") for case in skipped)
        return results

    async def _request(self, path: str, payload: dict[str, Any], *, deadline: float | None) -> dict[str, Any]:
        key = hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        headers = {"Authorization": self.settings.onlinecompiler_api_key, "Content-Type": "application/json", "Idempotency-Key": key}
        for attempt in range(3):
            remaining = max(1.0, (deadline - time.monotonic()) if deadline else 70.0)
            response = await self.client.post(
                f"{self.settings.onlinecompiler_base_url}{path}",
                json=payload,
                headers=headers,
                timeout=httpx.Timeout(min(70.0, remaining), connect=min(5.0, remaining)),
            )
            if response.status_code in (429, 503) and attempt < 2:
                delay = self._retry_after(response.headers.get("Retry-After"))
                if deadline is not None:
                    delay = min(delay, max(0.0, deadline - time.monotonic()))
                if delay <= 0:
                    raise RuntimeError("compiler retry window expired")
                await asyncio.sleep(delay)
                continue
            response.raise_for_status()
            data = response.json()
            if not isinstance(data, dict):
                raise ValueError("compiler response was not a JSON object")
            return data
        raise RuntimeError("compiler provider remained unavailable after bounded retries")

    @staticmethod
    def _retry_after(value: str | None) -> float:
        if not value:
            return 1.0
        try:
            return min(10.0, max(0.2, float(value)))
        except ValueError:
            return 1.0

    def _prepare_code(self, solution: ReferenceSolution) -> str:
        if solution.style != "function":
            return solution.source
        if not solution.entrypoint or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", solution.entrypoint):
            raise ValueError("function entrypoint must be a safe identifier")
        params = [self._parameter(item) for item in solution.parameters]
        if solution.language == "python":
            names = ", ".join(f"__pc_args[{json.dumps(param.name)}]" for param in params)
            return solution.source + "\n\nimport json as __pc_json, sys as __pc_sys\n__pc_args = __pc_json.load(__pc_sys.stdin)\n__pc_result = " + solution.entrypoint + f"({names})\nprint(__pc_json.dumps(__pc_result, ensure_ascii=False, separators=(',', ':')))\n"
        if any(param.type.lower() not in SUPPORTED_FUNCTION_TYPES for param in params):
            raise ValueError("function mode supports only bounded scalar parameters for this language adapter")
        if solution.language == "cpp":
            declarations = "; ".join(f"{self._cpp_type(param.type)} {param.name}" for param in params) + ";"
            args = ", ".join(param.name for param in params)
            return f"#include <bits/stdc++.h>\nusing namespace std;\n{solution.source}\nint main() {{ {declarations} " + " ".join(f"cin >> {param.name};" for param in params) + f" auto __pc_result = {solution.entrypoint}({args}); cout << __pc_result << '\\n'; }}\n"
        if solution.language == "c":
            declarations = "; ".join(f"{self._c_type(param.type)} {param.name}" for param in params) + ";"
            args = ", ".join(param.name for param in params)
            return f"#include <stdio.h>\n{solution.source}\nint main(void) {{ {declarations} " + " ".join(f"scanf(\"{self._c_scan(param.type)}\", &{param.name});" for param in params) + f" printf(\"%d\\n\", {solution.entrypoint}({args})); return 0; }}\n"
        if solution.language == "java":
            declarations = ", ".join(f"{self._java_type(param.type)} {param.name}" for param in params)
            args = ", ".join(param.name for param in params)
            reads = " ".join(f"{self._java_type(param.type)} {param.name} = __pc.next{self._java_reader(param.type)}();" for param in params)
            return "import java.util.*;\nclass Main {\n" + solution.source + f"\npublic static void main(String[] args) {{ Scanner __pc = new Scanner(System.in); {reads} System.out.println({solution.entrypoint}({args})); }}\n}}\n"
        raise ValueError("unsupported function language")

    @staticmethod
    def _parameter(value: FunctionParameter | str) -> FunctionParameter:
        if isinstance(value, FunctionParameter):
            return value
        text = value.strip()
        if ":" in text:
            name, type_name = text.split(":", 1)
        else:
            name, type_name = text, "string"
        return FunctionParameter(name=name.strip(), type=type_name.strip())

    @staticmethod
    def _cpp_type(type_name: str) -> str:
        return {"int": "int", "integer": "int", "long": "long long", "long long": "long long", "float": "double", "double": "double", "bool": "bool", "boolean": "bool", "string": "string", "str": "string"}[type_name.lower()]

    @staticmethod
    def _c_type(type_name: str) -> str:
        return {"int": "int", "integer": "int", "long": "long long", "long long": "long long", "float": "double", "double": "double", "bool": "int", "boolean": "int", "string": "char*", "str": "char*"}[type_name.lower()]

    @staticmethod
    def _c_scan(type_name: str) -> str:
        return {"int": "%d", "integer": "%d", "long": "%lld", "long long": "%lld", "float": "%lf", "double": "%lf", "bool": "%d", "boolean": "%d", "string": "%ms", "str": "%ms"}[type_name.lower()]

    @staticmethod
    def _java_type(type_name: str) -> str:
        return {"int": "int", "integer": "int", "long": "long", "long long": "long", "float": "double", "double": "double", "bool": "boolean", "boolean": "boolean", "string": "String", "str": "String"}[type_name.lower()]

    @staticmethod
    def _java_reader(type_name: str) -> str:
        return {"int": "Int", "integer": "Int", "long": "Long", "long long": "Long", "float": "Double", "double": "Double", "bool": "Boolean", "boolean": "Boolean", "string": "" , "str": ""}[type_name.lower()]

    @staticmethod
    def _stdin(value: Any, style: str = "standard_io", parameters: list[FunctionParameter] | None = None, language: str = "python") -> str:
        if style == "function":
            if language == "python":
                return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
            if parameters is not None and not isinstance(value, dict):
                values = value if isinstance(value, list) else [value]
                return " ".join(CompilerAdapter._wire_scalar(item) for item in values) + "\n"
            if parameters is not None and isinstance(value, dict):
                return " ".join(CompilerAdapter._wire_scalar(value.get(parameter.name)) for parameter in parameters) + "\n"
            return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
        if isinstance(value, str):
            return value
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))

    @staticmethod
    def _wire_scalar(value: Any) -> str:
        if isinstance(value, bool):
            return "1" if value else "0"
        if isinstance(value, str):
            if any(char.isspace() for char in value):
                raise ValueError("non-Python function string parameters cannot contain whitespace")
            return value
        return str(value)

    @staticmethod
    def _expected_text(value: Any) -> str:
        return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, separators=(",", ":"))

    def _evidence(self, case: TestCase, item: Any, policy: str, style: str) -> ExecutionEvidence:
        if not isinstance(item, dict):
            return self._inconclusive(case, "provider returned a malformed test result")
        actual_value = item.get("output") if item.get("output") is not None else item.get("stdout")
        actual = None if actual_value is None else str(actual_value)
        if actual is not None and len(actual.encode("utf-8", errors="replace")) > self.settings.max_output_bytes:
            return self._make_evidence(case, "inconclusive", actual[: self.settings.max_output_bytes], "application output cap was exceeded", str(item.get("status") or item.get("verdict") or "") or None, item, truncated=True)
        error = item.get("error") or item.get("stderr")
        raw_status = str(item.get("status") or item.get("verdict") or "").strip().lower().replace(" ", "_").replace("-", "_")
        provider_status = raw_status or None
        mapped = {"ce": "compile_error", "compilation_error": "compile_error", "compile_error": "compile_error", "re": "runtime_error", "runtime_error": "runtime_error", "tle": "timeout", "time_limit_exceeded": "timeout", "timeout": "timeout", "mle": "memory_limit", "memory_limit_exceeded": "memory_limit", "memory_limit": "memory_limit", "ole": "inconclusive", "output_limit_exceeded": "inconclusive", "wa": "wrong_answer", "wrong_answer": "wrong_answer", "skipped": "skipped", "accepted": "passed", "passed": "passed", "success": "passed", "ok": "passed"}.get(raw_status)
        if mapped in {"compile_error", "runtime_error", "timeout", "memory_limit", "skipped"}:
            return self._make_evidence(case, mapped, actual, error, provider_status, item)
        if item.get("truncated"):
            return self._make_evidence(case, "inconclusive", actual, "provider truncated the output", provider_status, item, truncated=True)
        if mapped == "passed" and actual is None:
            return self._make_evidence(case, "inconclusive", None, "provider reported success without stdout", provider_status, item)
        if mapped == "wrong_answer":
            return self._make_evidence(case, "wrong_answer", actual, error or "provider reported wrong answer", provider_status, item)
        if actual is None:
            return self._make_evidence(case, "inconclusive", None, error or "provider omitted stdout", provider_status, item)
        matched, reason = compare_output(case.expected, actual, policy)
        return self._make_evidence(case, "passed" if matched else "wrong_answer", actual, None if matched else reason, provider_status, item)

    def _make_evidence(self, case: TestCase, status: str, actual: str | None, error: Any, provider_status: str | None, item: dict[str, Any], truncated: bool = False) -> ExecutionEvidence:
        return ExecutionEvidence(test_id=case.id, status=status, input=self._stdin(case.input), expected=self._expected_text(case.expected), actual=actual, error=str(error) if error else None, runtime_ms=self._number(item.get("time_ms"), 1) if item.get("time_ms") is not None else self._number(item.get("time"), 1000), memory_kb=self._number(item.get("memory_kb"), 1) if item.get("memory_kb") is not None else self._number(item.get("memory"), 1), provider_status=provider_status, truncated=truncated or bool(item.get("truncated")), exit_code=self._int(item.get("exit_code")), signal=str(item.get("signal")) if item.get("signal") is not None else None)

    def _unavailable(self, case: TestCase, error: str) -> ExecutionEvidence:
        return ExecutionEvidence(test_id=case.id, status="unavailable", input=self._stdin(case.input), expected=self._expected_text(case.expected), error=error)

    def _inconclusive(self, case: TestCase, error: str) -> ExecutionEvidence:
        return ExecutionEvidence(test_id=case.id, status="inconclusive", input=self._stdin(case.input), expected=self._expected_text(case.expected), error=error)

    @staticmethod
    def _number(value: Any, multiplier: float) -> float | None:
        try:
            return float(value) * multiplier if value is not None else None
        except (TypeError, ValueError):
            return None

    @staticmethod
    def _int(value: Any) -> int | None:
        try:
            return int(value) if value is not None else None
        except (TypeError, ValueError):
            return None

    @staticmethod
    def _safe_error(exc: Exception) -> str:
        if isinstance(exc, httpx.HTTPStatusError):
            return f"compiler provider returned HTTP {exc.response.status_code}"
        return type(exc).__name__
