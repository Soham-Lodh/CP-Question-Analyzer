from __future__ import annotations

import asyncio
import re
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Any

from .comparator import compare_output
from .config import Settings
from .execution import CompilerAdapter
from .llm import GroqReviewer
from .schemas import Evidence, ExecutionEvidence, Finding, ModuleStatus, Report, Submission, TestCase

EventSink = Callable[[str, dict[str, Any]], Awaitable[None]]


class ReviewService:
    def __init__(self, settings: Settings, compiler: CompilerAdapter, reviewer: GroqReviewer):
        self.settings = settings
        self.compiler = compiler
        self.reviewer = reviewer

    async def stream(self, submission: Submission, cases: list[TestCase], sink: EventSink) -> AsyncIterator[dict[str, Any]]:
        review_id = f"rev-{uuid.uuid4().hex[:10]}"
        started = time.monotonic()
        seq = 0
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()

        async def emit(event: str, payload: dict[str, Any]) -> None:
            nonlocal seq
            seq += 1
            await queue.put({"event": event, "data": {"seq": seq, "review_id": review_id, "timestamp": time.time(), "elapsed_ms": round((time.monotonic() - started) * 1000), **payload}})

        async def work() -> None:
            evidence: list[Evidence] = []
            findings: list[Finding] = []
            modules: list[ModuleStatus] = []
            executions: list[ExecutionEvidence] = []
            limitations: list[str] = []
            try:
                await emit("accepted", {"stage": "admission", "message": "Review accepted; processing remains in memory."})
                await emit("stage_started", {"stage": "parsing", "message": f"Validated {len(cases)} test cases."})
                for case in cases:
                    evidence.append(Evidence(id=f"test:{case.id}", kind="test", label=f"Test case {case.id}", detail=f"Parsed from row {case.row}."))
                await emit("stage_completed", {"stage": "parsing", "message": "Structured test cases are ready."})

                await emit("stage_started", {"stage": "reference_execution", "message": "Running the reference solution remotely when configured."})
                if submission.reference_solution:
                    executions = await self.compiler.run(submission.reference_solution, cases, submission.comparison_policy, submission.time_limit_ms, submission.memory_limit_mb)
                    for execution in executions:
                        evidence.append(Evidence(id=f"execution:{execution.test_id}", kind="execution", label=f"Execution {execution.test_id}", detail=execution.status))
                    if any(x.status == "unavailable" for x in executions):
                        limitations.append("Reference execution was not live-verified because ONLINECOMPILER_API_KEY is not configured.")
                else:
                    limitations.append("No reference solution was supplied; execution-dependent checks are incomplete.")
                await emit("stage_progress", {"stage": "reference_execution", "completed_units": len(executions), "total_units": len(cases), "message": f"Recorded {len(executions)} execution results."})
                await emit("stage_completed", {"stage": "reference_execution", "message": "Execution evidence recorded without local code execution."})

                await emit("stage_started", {"stage": "statement_extraction", "message": "Building the canonical problem specification."})
                statement_findings = self._deterministic_statement_checks(submission, cases, evidence)
                findings.extend(statement_findings)
                modules.append(ModuleStatus(module_id="statement", label="Statement audit", status="completed", findings_count=len(statement_findings)))
                await emit("module_status", {"module_id": "statement", "label": "Statement audit", "status": "completed", "findings_count": len(statement_findings)})
                await emit("stage_completed", {"stage": "statement_extraction", "message": "Canonical specification prepared."})

                await emit("stage_started", {"stage": "parallel_audits", "message": "Running independent review modules concurrently."})
                module_defs = [("algorithm", "Algorithm and complexity"), ("constraints", "Constraint consistency"), ("samples", "Sample and test coverage"), ("editorial", "Editorial proof"), ("alternative", "Unintended solution paths")]
                async def run_module(module_id: str, label: str) -> tuple[str, str, dict[str, Any]]:
                    result = await self.reviewer.audit(module_id, label, submission.model_dump(exclude_none=True), {"evidence": [item.model_dump() for item in evidence], "executions": [item.model_dump() for item in executions]})
                    return module_id, label, result
                results = await asyncio.gather(*(run_module(*item) for item in module_defs), return_exceptions=True)
                for item, result in zip(module_defs, results):
                    module_id, label = item
                    if isinstance(result, Exception):
                        status, reason, ai_findings = "failed", "module exception", []
                    else:
                        _, _, parsed = result
                        status, reason, ai_findings = parsed.get("status", "failed"), parsed.get("reason"), parsed.get("findings", [])
                    if status == "skipped":
                        limitations.append(f"{label} skipped: {reason}.")
                    for index, raw in enumerate(ai_findings[:8], start=1):
                        refs = [ref for ref in raw.get("evidence_refs", []) if any(e.id == ref for e in evidence)]
                        finding = Finding(id=f"{module_id}-{index}", component=module_id, severity=raw.get("severity", "medium") if raw.get("severity") in {"critical", "high", "medium", "low", "informational"} else "medium", title=str(raw.get("title", "Audit observation"))[:200], explanation=str(raw.get("explanation", "No explanation returned."))[:2000], evidence_status="inferred" if refs else "unverified", evidence_refs=refs, recommendation=str(raw.get("recommendation", "Review this component manually."))[:1000])
                        findings.append(finding)
                    module_status = "completed" if status == "completed" else "skipped" if status == "skipped" else "failed"
                    modules.append(ModuleStatus(module_id=module_id, label=label, status=module_status, reason=reason, findings_count=len(ai_findings)))
                    await emit("module_status", {"module_id": module_id, "label": label, "status": module_status, "reason": reason, "findings_count": len(ai_findings)})
                await emit("stage_completed", {"stage": "parallel_audits", "message": "Independent modules finished or reported their limits."})

                await emit("stage_started", {"stage": "difficulty_similarity", "message": "Estimating difficulty and checking the local corpus."})
                difficulty = self._difficulty(submission)
                related: list[dict[str, Any]] = []
                limitations.append("Similarity search is unavailable until a permitted local corpus is configured; no global uniqueness claim is made.")
                await emit("stage_completed", {"stage": "difficulty_similarity", "message": "Difficulty estimate recorded; corpus coverage disclosed."})

                await emit("stage_started", {"stage": "reconciliation", "message": "Reconciling deterministic evidence and module outputs."})
                findings.extend(self._execution_findings(executions, evidence))
                await emit("stage_completed", {"stage": "reconciliation", "message": "Evidence references were checked before report assembly."})

                verdict = self._verdict(findings, modules, executions, submission)
                report = Report(review_id=review_id, verdict=verdict, completeness="complete" if all(m.status == "completed" for m in modules) and not any(x.status in {"unavailable", "inconclusive"} for x in executions) else "partial", module_statuses=modules, findings=findings, executions=executions, constraints=[constraint.model_dump() for constraint in submission.constraints], difficulty=difficulty, related_problems=related, coverage={"supplied_cases": len(cases), "categories": sorted({case.category for case in cases if case.category}), "duplicate_inputs": self._duplicate_inputs(cases)}, improvements=self._improvements(submission, findings), limitations=limitations, usage_summary={"groq_configured": self.reviewer.available, "compiler_configured": bool(self.settings.onlinecompiler_api_key), "test_cases": len(cases)}, evidence=evidence)
                await emit("stage_started", {"stage": "report_assembly", "message": "Assembling the final evidence-backed report."})
                await emit("stage_completed", {"stage": "report_assembly", "message": "Report assembly complete."})
                await emit("report", {"stage": "report_assembly", "message": "Review report assembled.", "report": report.model_dump()})
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                await emit("error", {"stage": "report_assembly", "message": f"Review stopped safely: {type(exc).__name__}"})
            finally:
                await emit("done", {"message": "Review stream closed."})

        task = asyncio.create_task(work())
        try:
            while True:
                if task.done() and queue.empty():
                    break
                try:
                    item = await asyncio.wait_for(queue.get(), timeout=10)
                    yield item
                except asyncio.TimeoutError:
                    yield {"event": "heartbeat", "data": {"seq": seq, "review_id": review_id, "timestamp": time.time(), "elapsed_ms": round((time.monotonic() - started) * 1000), "message": "Review is still running."}}
        finally:
            if not task.done():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)

    @staticmethod
    def _deterministic_statement_checks(submission: Submission, cases: list[TestCase], evidence: list[Evidence]) -> list[Finding]:
        findings: list[Finding] = []
        lower = submission.statement.lower()
        vague = [word for word in ("some", "properly", "etc.", "as usual", "obvious") if word in lower]
        if vague:
            findings.append(Finding(id="statement-ambiguity-1", component="statement", severity="medium", title="Potentially vague wording", explanation=f"The statement contains wording that may be interpreted differently: {', '.join(vague)}.", evidence_status="inferred", evidence_refs=[], recommendation="Replace vague wording with measurable definitions or explicit conditions."))
        if not submission.input_format.strip() or not submission.output_format.strip():
            findings.append(Finding(id="statement-format-1", component="statement", severity="high", title="Input or output format is missing", explanation="A solver cannot reliably construct or verify a solution without a precise I/O contract.", evidence_status="confirmed", evidence_refs=[], recommendation="Add exact field order, types, separators and output formatting rules."))
        if not cases:
            findings.append(Finding(id="tests-empty-1", component="coverage", severity="critical", title="No valid test cases were parsed", explanation="The review cannot validate samples or compare execution without at least one valid row.", evidence_status="confirmed", evidence_refs=[], recommendation="Upload a CSV/XLSX with input and output columns and valid JSON cell contents."))
        return findings

    @staticmethod
    def _execution_findings(executions: list[ExecutionEvidence], evidence: list[Evidence]) -> list[Finding]:
        findings: list[Finding] = []
        for execution in executions:
            ref = f"execution:{execution.test_id}"
            if execution.status == "wrong_answer":
                findings.append(Finding(id=f"execution-{execution.test_id}", component="reference", severity="critical", title=f"Reference output disagrees on {execution.test_id}", explanation=execution.error or "Actual output differs from the expected output.", evidence_status="confirmed", evidence_refs=[ref], recommendation="Reconcile the reference solution, expected output and comparison policy for this case."))
            elif execution.status in {"compile_error", "runtime_error", "timeout", "memory_limit"}:
                findings.append(Finding(id=f"execution-{execution.test_id}", component="reference", severity="critical", title=f"Reference execution failed on {execution.test_id}", explanation=execution.error or execution.status, evidence_status="confirmed", evidence_refs=[ref], recommendation="Fix the reference solution or adjust the declared resource contract."))
        return findings

    @staticmethod
    def _difficulty(submission: Submission) -> dict[str, Any]:
        text = f"{submission.statement} {submission.intended_algorithm or ''}".lower()
        tags = [tag for term, tag in (("graph", "graphs"), ("tree", "trees"), ("dynamic", "dynamic programming"), ("greedy", "greedy"), ("binary search", "binary search"), ("number theory", "number theory"), ("segment", "data structures")) if term in text]
        score = min(5, max(1, 1 + len(tags) + (1 if submission.editorial else 0)))
        labels = {1: "easy", 2: "easy–medium", 3: "medium", 4: "medium–hard", 5: "hard"}
        return {"range": labels[score], "concept_tags": sorted(set(tags)) or ["not enough structured signals"], "rubric": {"discovery": score, "proof": 2 if submission.editorial else 1, "implementation": 2 if submission.reference_solution else 1, "edge_cases": 1}, "justification": "Heuristic range based on supplied concepts and artifacts; it is not a calibrated contest rating."}

    @staticmethod
    def _duplicate_inputs(cases: list[TestCase]) -> int:
        values = [repr(case.input) for case in cases]
        return len(values) - len(set(values))

    @staticmethod
    def _verdict(findings: list[Finding], modules: list[ModuleStatus], executions: list[ExecutionEvidence], submission: Submission) -> str:
        if any(f.severity == "critical" and f.evidence_status == "confirmed" for f in findings):
            return "CRITICAL_FAILURE"
        if any(f.severity == "high" for f in findings):
            return "REVISION_REQUIRED"
        if any(m.status in {"failed", "skipped"} for m in modules) or any(x.status in {"unavailable", "inconclusive"} for x in executions):
            return "REVIEW_INCOMPLETE"
        return "NEEDS_IMPROVEMENT" if findings else "CHECKS_PASSED"

    @staticmethod
    def _improvements(submission: Submission, findings: list[Finding]) -> list[str]:
        improvements = ["Add boundary, adversarial and maximum-size cases with categories.", "Keep the statement, constraints, reference solution and editorial in one consistent vocabulary."]
        if not submission.editorial:
            improvements.append("Add an editorial with proof obligations and complexity analysis.")
        if not submission.intended_algorithm:
            improvements.append("Optionally provide the intended algorithm so algorithm/constraint checks can be more specific.")
        return improvements
