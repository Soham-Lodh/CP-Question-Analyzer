from __future__ import annotations

import asyncio
import re
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Any

from .config import Settings
from .execution import CompilerAdapter
from .llm import AIReviewBudget, GroqReviewer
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
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=512)
        state: dict[str, Any] = {"timed_out": False}

        async def emit(event: str, payload: dict[str, Any]) -> None:
            nonlocal seq
            seq += 1
            item = {"event": event, "data": {"seq": seq, "review_id": review_id, "timestamp": time.time(), "elapsed_ms": round((time.monotonic() - started) * 1000), **payload}}
            await queue.put(item)

        async def work() -> None:
            evidence: list[Evidence] = []
            findings: list[Finding] = []
            modules: list[ModuleStatus] = []
            executions: list[ExecutionEvidence] = []
            limitations: list[str] = []
            state.update({"evidence": evidence, "findings": findings, "modules": modules, "executions": executions, "limitations": limitations})
            deadline = started + self.settings.max_review_seconds
            try:
                await emit("accepted", {"stage": "admission", "message": "Review accepted; processing remains in memory."})
                await emit("stage_started", {"stage": "parsing", "message": f"Validated {len(cases)} test cases."})
                for case in cases:
                    evidence.append(Evidence(id=f"test:{case.id}", kind="test", label=f"Test case {case.id}", detail=f"row={case.row}; input={self._short(case.input)}; expected={self._short(case.expected)}"))
                duplicate_findings = self._duplicate_findings(cases, evidence)
                findings.extend(duplicate_findings)
                await emit("stage_progress", {"stage": "parsing", "completed_units": len(cases), "total_units": len(cases), "message": f"Parsed {len(cases)} test cases with bounded evidence."})
                await emit("stage_completed", {"stage": "parsing", "message": "Structured test cases are ready."})

                await emit("stage_started", {"stage": "reference_execution", "message": "Running the reference solution remotely when configured."})
                if submission.reference_solution:
                    async def execution_progress(done: int, total: int, message: str) -> None:
                        await emit("stage_progress", {"stage": "reference_execution", "completed_units": done, "total_units": total, "message": message})
                    executions = await self.compiler.run(submission.reference_solution, cases, submission.comparison_policy, submission.time_limit_ms, submission.memory_limit_mb, progress=execution_progress, deadline=deadline)
                    for execution in executions:
                        evidence.append(Evidence(id=f"execution:{execution.test_id}", kind="execution", label=f"Execution {execution.test_id}", detail=f"status={execution.status}; actual={self._short(execution.actual)}; error={self._short(execution.error)}"))
                    if any(x.status in {"unavailable", "inconclusive"} for x in executions):
                        limitations.append("Some reference executions were unavailable or inconclusive; those rows are not passes.")
                else:
                    limitations.append("No reference solution was supplied; execution-dependent checks are incomplete.")
                await emit("stage_completed", {"stage": "reference_execution", "message": f"Recorded {len(executions)} execution results."})

                await emit("stage_started", {"stage": "statement_extraction", "message": "Building the canonical problem specification."})
                deterministic = self._deterministic_checks(submission, cases, executions, evidence)
                findings.extend(deterministic)
                modules.append(ModuleStatus(module_id="statement", label="Statement and deterministic checks", status="completed", findings_count=len(deterministic)))
                await emit("module_status", {"module_id": "statement", "label": "Statement and deterministic checks", "status": "completed", "findings_count": len(deterministic)})
                await emit("stage_completed", {"stage": "statement_extraction", "message": "Canonical specification and deterministic checks prepared."})

                await emit("stage_started", {"stage": "parallel_audits", "message": "Running independent review modules concurrently."})
                module_defs = [("algorithm", "Algorithm and complexity"), ("constraints", "Constraint consistency"), ("samples", "Sample and test coverage"), ("editorial", "Editorial proof"), ("alternative", "Unintended solution paths")]
                budget = AIReviewBudget(self.settings.max_ai_calls_per_review, self.settings.max_review_tokens)
                bounded_evidence = self._bounded_ai_evidence(cases, executions, evidence)
                tasks = {asyncio.create_task(self.reviewer.audit(module_id, label, submission.model_dump(exclude_none=True), bounded_evidence, budget)): (module_id, label) for module_id, label in module_defs}
                while tasks:
                    done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                    for task in done:
                        module_id, label = tasks.pop(task)
                        try:
                            parsed = task.result()
                        except asyncio.CancelledError:
                            raise
                        except Exception:
                            parsed = {"status": "failed", "reason": "module exception", "findings": []}
                        status = parsed.get("status") if parsed.get("status") in {"completed", "failed", "skipped", "timeout"} else "failed"
                        reason = str(parsed.get("reason"))[:400] if parsed.get("reason") else None
                        raw_findings = parsed.get("findings", [])
                        if not isinstance(raw_findings, list):
                            status, reason, raw_findings = "failed", "provider returned a malformed findings list", []
                        added = 0
                        for index, raw in enumerate(raw_findings[:8], start=1):
                            if not isinstance(raw, dict):
                                status, reason = "failed", "provider returned a malformed finding"
                                continue
                            refs = [ref for ref in raw.get("evidence_refs", []) if isinstance(ref, str) and any(e.id == ref for e in evidence)]
                            finding = Finding(id=f"{module_id}-{index}-{uuid.uuid4().hex[:5]}", component=module_id, severity=raw.get("severity", "medium") if raw.get("severity") in {"critical", "high", "medium", "low", "informational"} else "medium", title=str(raw.get("title", "Audit observation"))[:200], explanation=str(raw.get("explanation", "No explanation returned."))[:2000], evidence_status="inferred" if refs else "unverified", evidence_refs=refs, recommendation=str(raw.get("recommendation", "Review this component manually."))[:1000])
                            findings.append(finding)
                            added += 1
                        modules.append(ModuleStatus(module_id=module_id, label=label, status=status, reason=reason, findings_count=added))
                        await emit("module_status", {"module_id": module_id, "label": label, "status": status, "reason": reason, "findings_count": added})
                await emit("stage_completed", {"stage": "parallel_audits", "message": "Independent modules finished or reported their limits."})

                await emit("stage_started", {"stage": "difficulty_similarity", "message": "Estimating difficulty and checking the local corpus."})
                difficulty = self._difficulty(submission, cases)
                related: list[dict[str, Any]] = []
                limitations.append("Similarity search is unavailable until a permitted local corpus is configured; no global uniqueness claim is made.")
                await emit("stage_completed", {"stage": "difficulty_similarity", "message": "Difficulty estimate recorded; corpus coverage disclosed."})

                await emit("stage_started", {"stage": "reconciliation", "message": "Reconciling deterministic evidence and module outputs."})
                findings.extend(self._execution_findings(executions))
                await emit("stage_completed", {"stage": "reconciliation", "message": "Evidence references were checked before report assembly."})

                report = self._make_report(review_id, submission, cases, findings, modules, executions, evidence, difficulty, related, limitations)
                await emit("stage_started", {"stage": "report_assembly", "message": "Assembling the final evidence-backed report."})
                await emit("stage_completed", {"stage": "report_assembly", "message": "Report assembly complete."})
                await emit("report", {"stage": "report_assembly", "message": "Review report assembled.", "report": report.model_dump()})
            except asyncio.TimeoutError:
                limitations.append("Review deadline reached; remaining modules were cancelled and results are partial.")
                report = self._make_report(review_id, submission, cases, findings, modules, executions, evidence, self._difficulty(submission, cases), [], limitations)
                await emit("warning", {"stage": "report_assembly", "message": "Review deadline reached; returning partial evidence."})
                await emit("report", {"stage": "report_assembly", "message": "Partial report assembled.", "report": report.model_dump()})
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                await emit("error", {"stage": "report_assembly", "message": f"Review stopped safely: {type(exc).__name__}"})
            finally:
                if not state.get("timed_out"):
                    await emit("done", {"message": "Review stream closed."})

        task = asyncio.create_task(work())
        try:
            while True:
                if task.done() and queue.empty():
                    break
                try:
                    yield await asyncio.wait_for(queue.get(), timeout=10)
                except asyncio.TimeoutError:
                    if not task.done() and time.monotonic() - started >= self.settings.max_review_seconds:
                        state["timed_out"] = True
                        task.cancel()
                        await asyncio.gather(task, return_exceptions=True)
                        partial = self._make_report(review_id, submission, cases, state["findings"], state["modules"], state["executions"], state["evidence"], self._difficulty(submission, cases), [], state["limitations"] + ["Review deadline reached; remaining work was cancelled."])
                        await emit("warning", {"stage": "report_assembly", "message": "Review deadline reached; returning partial evidence."})
                        await emit("report", {"stage": "report_assembly", "message": "Partial report assembled.", "report": partial.model_dump()})
                        await emit("done", {"message": "Review stream closed."})
                        continue
                    yield {"event": "heartbeat", "data": {"seq": seq, "review_id": review_id, "timestamp": time.time(), "elapsed_ms": round((time.monotonic() - started) * 1000), "message": "Review is still running."}}
        finally:
            if not task.done():
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)

    def _make_report(self, review_id: str, submission: Submission, cases: list[TestCase], findings: list[Finding], modules: list[ModuleStatus], executions: list[ExecutionEvidence], evidence: list[Evidence], difficulty: dict[str, Any], related: list[dict[str, Any]], limitations: list[str]) -> Report:
        verdict = self._verdict(findings, modules, executions, submission)
        incomplete_execution = not submission.reference_solution or any(x.status in {"unavailable", "inconclusive", "skipped"} for x in executions)
        complete = all(m.status == "completed" for m in modules) and not incomplete_execution and submission.reference_solution is not None
        coverage = {"supplied_cases": len(cases), "categories": sorted({case.category for case in cases if case.category}), "duplicate_inputs": self._duplicate_inputs(cases), "status_counts": self._status_counts(executions), "conflicting_duplicate_inputs": self._conflicting_duplicates(cases)}
        return Report(review_id=review_id, verdict=verdict, completeness="complete" if complete else "partial", module_statuses=modules, findings=findings, executions=executions, constraints=[constraint.model_dump() for constraint in submission.constraints], difficulty=difficulty, related_problems=related, coverage=coverage, improvements=self._improvements(submission, findings), limitations=limitations, usage_summary={"groq_configured": self.reviewer.available, "compiler_configured": bool(self.settings.onlinecompiler_api_key), "test_cases": len(cases)}, evidence=evidence)

    @staticmethod
    def _deterministic_checks(submission: Submission, cases: list[TestCase], executions: list[ExecutionEvidence], evidence: list[Evidence]) -> list[Finding]:
        findings: list[Finding] = []
        lower = submission.statement.lower()
        vague = sorted({word for word in ("some", "properly", "etc.", "as usual", "obvious") if re.search(rf"(?<![a-z]){re.escape(word)}(?![a-z])", lower)})
        if vague:
            findings.append(Finding(id="statement-ambiguity-1", component="statement", severity="medium", title="Potentially vague wording", explanation=f"The statement contains wording that may be interpreted differently: {', '.join(vague)}.", evidence_status="inferred", evidence_refs=[], recommendation="Replace vague wording with measurable definitions or explicit conditions."))
        if not submission.input_format.strip() or not submission.output_format.strip():
            findings.append(Finding(id="statement-format-1", component="statement", severity="high", title="Input or output format is missing", explanation="A solver cannot reliably construct or verify a solution without a precise I/O contract.", evidence_status="confirmed", evidence_refs=[], recommendation="Add exact field order, types, separators and output formatting rules."))
        if not cases:
            findings.append(Finding(id="tests-empty-1", component="coverage", severity="critical", title="No valid test cases were parsed", explanation="The review cannot validate samples or compare execution without at least one valid row.", evidence_status="confirmed", evidence_refs=[], recommendation="Upload a CSV/XLSX with input and output columns and valid cells."))
        for constraint in submission.constraints:
            if constraint.min is not None and constraint.max is not None and constraint.min > constraint.max:
                findings.append(Finding(id=f"constraint-{constraint.name}-bounds", component="constraints", severity="high", title=f"Invalid bounds for {constraint.name}", explanation="The declared minimum is greater than the declared maximum.", evidence_status="confirmed", evidence_refs=[], recommendation=f"Swap or correct the bounds for {constraint.name}."))
        findings.extend(ReviewService._constraint_case_findings(submission, cases))
        if submission.reference_solution and submission.expected_time_complexity and re.search(r"O\s*\(\s*1\s*\)", submission.expected_time_complexity, re.I) and re.search(r"\b(for|while)\b", submission.reference_solution.source):
            findings.append(Finding(id="complexity-claimed-constant", component="complexity", severity="medium", title="Claimed constant time conflicts with a loop in reference code", explanation="The reference source contains an iteration construct while the declared complexity is O(1). This is a static risk signal, not a proof of asymptotic complexity.", evidence_status="inferred", evidence_refs=[], recommendation="State the input-dependent complexity and distinguish parsing/storage work from the algorithm's main operation."))
        return findings

    @staticmethod
    def _constraint_case_findings(submission: Submission, cases: list[TestCase]) -> list[Finding]:
        findings: list[Finding] = []
        for constraint in submission.constraints:
            for case in cases:
                if not isinstance(case.input, dict) or constraint.name not in case.input:
                    continue
                value = case.input[constraint.name]
                numeric = value if isinstance(value, (int, float)) and not isinstance(value, bool) else None
                if numeric is not None and ((constraint.min is not None and numeric < constraint.min) or (constraint.max is not None and numeric > constraint.max)):
                    findings.append(Finding(id=f"constraint-case-{case.id}-{constraint.name}", component="constraints", severity="high", title=f"Test {case.id} violates {constraint.name}", explanation=f"The supplied value {numeric} is outside the declared range.", evidence_status="confirmed", evidence_refs=[f"test:{case.id}"], recommendation=f"Correct the test or update the {constraint.name} contract; do not use an out-of-domain case as correctness evidence."))
                if constraint.length is not None and hasattr(value, "__len__") and len(value) > constraint.length:
                    findings.append(Finding(id=f"constraint-length-{case.id}-{constraint.name}", component="constraints", severity="high", title=f"Test {case.id} exceeds {constraint.name} length", explanation=f"The supplied value has length {len(value)} but the declared maximum is {constraint.length}.", evidence_status="confirmed", evidence_refs=[f"test:{case.id}"], recommendation=f"Correct the test or raise the declared length bound with a complexity review."))
        return findings

    @staticmethod
    def _duplicate_findings(cases: list[TestCase], evidence: list[Evidence]) -> list[Finding]:
        by_input: dict[str, list[TestCase]] = {}
        for case in cases:
            by_input.setdefault(repr(case.input), []).append(case)
        findings: list[Finding] = []
        for group in by_input.values():
            if len(group) > 1 and len({repr(case.expected) for case in group}) > 1:
                refs = [f"test:{case.id}" for case in group]
                findings.append(Finding(id=f"duplicate-conflict-{group[0].id}", component="coverage", severity="critical", title="Duplicate input has conflicting expected outputs", explanation="The same normalized input is paired with incompatible expected outputs.", evidence_status="confirmed", evidence_refs=refs, recommendation="Resolve the expected-output conflict or assign distinct inputs before relying on the matrix."))
        return findings

    @staticmethod
    def _execution_findings(executions: list[ExecutionEvidence]) -> list[Finding]:
        findings: list[Finding] = []
        for execution in executions:
            ref = f"execution:{execution.test_id}"
            if execution.status == "wrong_answer":
                findings.append(Finding(id=f"execution-{execution.test_id}", component="reference", severity="critical", title=f"Reference output disagrees on {execution.test_id}", explanation=execution.error or "Actual output differs from the expected output.", evidence_status="confirmed", evidence_refs=[ref], recommendation="Reconcile the reference solution, expected output and comparison policy for this case."))
            elif execution.status in {"compile_error", "runtime_error", "timeout", "memory_limit"}:
                findings.append(Finding(id=f"execution-{execution.test_id}", component="reference", severity="critical", title=f"Reference execution failed on {execution.test_id}", explanation=execution.error or execution.status, evidence_status="confirmed", evidence_refs=[ref], recommendation="Fix the reference solution or adjust the declared resource contract."))
        return findings

    @staticmethod
    def _difficulty(submission: Submission, cases: list[TestCase]) -> dict[str, Any]:
        text = f"{submission.statement} {submission.intended_algorithm or ''}".lower()
        terms = [(r"\bgraph|shortest path\b", "graphs"), (r"\btree\b", "trees"), (r"\bdynamic programming|\bdp\b", "dynamic programming"), (r"\bgreedy\b", "greedy"), (r"\bbinary search\b", "binary search"), (r"\bnumber theory\b", "number theory"), (r"\bsegment tree\b", "data structures")]
        tags = sorted({tag for pattern, tag in terms if re.search(pattern, text)})
        score = min(5, max(1, len(tags) + (1 if re.search(r"log|heap|invariant|proof", text) else 0)))
        labels = {1: "easy", 2: "easy–medium", 3: "medium", 4: "medium–hard", 5: "hard"}
        return {"range": labels[score], "target_platform": submission.target_platform or "unspecified", "concept_tags": tags or ["not enough structured signals"], "rubric": {"discovery": score, "proof": 2 if submission.editorial else 1, "implementation": 2 if submission.reference_solution else 1, "edge_cases": 1 if cases else 0}, "uncertainty": "heuristic; no calibrated rating dataset is configured", "justification": "Range uses explicit concepts and verified submission artifacts; it is not a calibrated contest rating."}

    @staticmethod
    def _bounded_ai_evidence(cases: list[TestCase], executions: list[ExecutionEvidence], evidence: list[Evidence]) -> dict[str, Any]:
        selected = cases[:12] + (cases[-4:] if len(cases) > 16 else [])
        execution_by_id = {item.test_id: item for item in executions}
        return {"evidence": [item.model_dump() for item in evidence if item.kind != "test"] + [{"id": f"test:{case.id}", "kind": "test", "label": case.id, "detail": {"input": case.input, "expected": case.expected, "category": case.category, "execution": execution_by_id.get(case.id).model_dump() if case.id in execution_by_id else None}} for case in selected], "test_summary": {"total": len(cases), "sampled_for_ai": len(selected), "categories": sorted({case.category for case in cases if case.category}), "execution_status_counts": ReviewService._status_counts(executions)}}

    @staticmethod
    def _status_counts(executions: list[ExecutionEvidence]) -> dict[str, int]:
        output: dict[str, int] = {}
        for item in executions:
            output[item.status] = output.get(item.status, 0) + 1
        return output

    @staticmethod
    def _duplicate_inputs(cases: list[TestCase]) -> int:
        values = [repr(case.input) for case in cases]
        return len(values) - len(set(values))

    @staticmethod
    def _conflicting_duplicates(cases: list[TestCase]) -> int:
        grouped: dict[str, set[str]] = {}
        for case in cases:
            grouped.setdefault(repr(case.input), set()).add(repr(case.expected))
        return sum(1 for values in grouped.values() if len(values) > 1)

    @staticmethod
    def _verdict(findings: list[Finding], modules: list[ModuleStatus], executions: list[ExecutionEvidence], submission: Submission) -> str:
        if any(f.severity == "critical" and f.evidence_status == "confirmed" for f in findings):
            return "CRITICAL_FAILURE"
        if any(f.severity == "high" for f in findings):
            return "REVISION_REQUIRED"
        if not submission.reference_solution:
            return "INSUFFICIENT_EVIDENCE"
        if any(m.status in {"failed", "skipped", "timeout"} for m in modules) or any(x.status in {"unavailable", "inconclusive", "skipped"} for x in executions):
            return "REVIEW_INCOMPLETE"
        return "NEEDS_IMPROVEMENT" if findings else "CHECKS_PASSED"

    @staticmethod
    def _improvements(submission: Submission, findings: list[Finding]) -> list[str]:
        improvements = ["Add boundary, adversarial and maximum-size cases with categories.", "Keep the statement, constraints, reference solution and editorial in one consistent vocabulary."]
        if not submission.editorial:
            improvements.append("Add an editorial with proof obligations and complexity analysis.")
        if not submission.intended_algorithm:
            improvements.append("Optionally provide the intended algorithm so algorithm/constraint checks can be more specific.")
        if not findings:
            improvements.append("Keep a wrong-solution regression case for each known failure mode.")
        return improvements

    @staticmethod
    def _short(value: Any) -> str:
        text = str(value)
        return text if len(text) <= 300 else text[:297] + "..."
