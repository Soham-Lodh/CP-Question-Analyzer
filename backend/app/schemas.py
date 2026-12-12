from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=False)


class Constraint(StrictModel):
    name: str = Field(min_length=1, max_length=100)
    type: str = Field(default="integer", max_length=80)
    min: float | int | None = None
    max: float | int | None = None
    length: int | None = Field(default=None, ge=0, le=1_000_000)
    relations: list[str] = Field(default_factory=list, max_length=8)


class FunctionParameter(StrictModel):
    name: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z_][A-Za-z0-9_]*$")
    type: str = Field(min_length=1, max_length=80)
    length: int | None = Field(default=None, ge=0, le=100_000)


class ReferenceSolution(StrictModel):
    language: Literal["c", "cpp", "python", "java"]
    style: Literal["standard_io", "function"] = "standard_io"
    source: str = Field(min_length=1, max_length=100_000)
    entrypoint: str | None = Field(default=None, max_length=120)
    parameters: list[FunctionParameter | str] = Field(default_factory=list, max_length=16)
    return_type: str | None = Field(default=None, max_length=100)
    mutated_parameters: list[str] = Field(default_factory=list, max_length=16)


class Submission(StrictModel):
    title: str = Field(min_length=3, max_length=200)
    statement: str = Field(min_length=20, max_length=50_000)
    input_format: str = Field(default="standard_io", max_length=2000)
    output_format: str = Field(default="standard_io", max_length=2000)
    review_mode: Literal["quick", "complete"] = "complete"
    intended_algorithm: str | None = Field(default=None, max_length=10_000)
    reference_solution: ReferenceSolution | None = None
    constraints: list[Constraint] = Field(default_factory=list, max_length=50)
    time_limit_ms: int | None = Field(default=None, ge=1, le=30_000)
    memory_limit_mb: int | None = Field(default=None, ge=1, le=512)
    expected_time_complexity: str | None = Field(default=None, max_length=200)
    expected_space_complexity: str | None = Field(default=None, max_length=200)
    target_platform: str | None = Field(default=None, max_length=100)
    target_difficulty: str | None = Field(default=None, max_length=100)
    editorial: str | None = Field(default=None, max_length=20_000)
    sample_explanations: str | None = Field(default=None, max_length=20_000)
    generator: str | None = Field(default=None, max_length=20_000)
    validator: str | None = Field(default=None, max_length=20_000)
    checker: str | None = Field(default=None, max_length=20_000)
    oracle: str | None = Field(default=None, max_length=20_000)
    wrong_solutions: list[str] = Field(default_factory=list, max_length=5)
    comparison_policy: Literal["exact", "tokens", "numeric", "json", "unordered", "custom"] = "tokens"
    test_case_mode: Literal["raw", "json"] = "raw"
    consent_external_processing: bool = False

    @model_validator(mode="after")
    def validate_mode_contract(self) -> "Submission":
        if self.review_mode == "complete":
            missing: list[str] = []
            if not self.input_format.strip():
                missing.append("input_format")
            if not self.output_format.strip():
                missing.append("output_format")
            if self.reference_solution is None:
                missing.append("reference_solution")
            if not self.constraints:
                missing.append("constraints")
            if self.time_limit_ms is None:
                missing.append("time_limit_ms")
            if self.memory_limit_mb is None:
                missing.append("memory_limit_mb")
            if not (self.editorial or "").strip():
                missing.append("editorial")
            if missing:
                raise ValueError("complete review requires: " + ", ".join(missing))
        if self.reference_solution and self.reference_solution.style == "function" and not self.reference_solution.entrypoint:
            raise ValueError("function reference_solution requires entrypoint")
        if self.comparison_policy == "custom" and not (self.checker or "").strip():
            raise ValueError("custom comparison_policy requires checker source")
        return self


class TestCase(StrictModel):
    id: str = Field(min_length=1, max_length=100)
    row: int = Field(ge=2)
    input: Any
    expected: Any
    category: str | None = Field(default=None, max_length=80)
    explanation: str | None = Field(default=None, max_length=2000)


class PreviewResponse(StrictModel):
    format: Literal["csv", "xlsx"]
    cases: list[TestCase]
    errors: list[str]
    total_rows: int
    accepted_rows: int


class Evidence(StrictModel):
    id: str
    kind: str
    label: str
    detail: str


class Finding(StrictModel):
    id: str
    component: str
    severity: Literal["critical", "high", "medium", "low", "informational"]
    title: str
    explanation: str
    evidence_status: Literal["confirmed", "inferred", "disputed", "unverified"]
    evidence_refs: list[str] = Field(default_factory=list)
    recommendation: str


class ModuleStatus(StrictModel):
    module_id: str
    label: str
    status: Literal["completed", "failed", "skipped", "timeout"]
    reason: str | None = None
    findings_count: int = 0


class ExecutionEvidence(StrictModel):
    test_id: str
    status: Literal["passed", "wrong_answer", "compile_error", "runtime_error", "timeout", "memory_limit", "skipped", "unavailable", "inconclusive"]
    input: str | None = None
    expected: str | None = None
    actual: str | None = None
    error: str | None = None
    runtime_ms: float | None = None
    memory_kb: float | None = None
    provider_status: str | None = None
    truncated: bool = False
    exit_code: int | None = None
    signal: str | None = None


class Report(StrictModel):
    review_id: str
    verdict: Literal["CRITICAL_FAILURE", "REVISION_REQUIRED", "NEEDS_IMPROVEMENT", "CHECKS_PASSED", "INSUFFICIENT_EVIDENCE", "REVIEW_INCOMPLETE"]
    completeness: Literal["complete", "partial", "incomplete"]
    module_statuses: list[ModuleStatus]
    findings: list[Finding]
    executions: list[ExecutionEvidence]
    constraints: list[dict[str, Any]]
    difficulty: dict[str, Any] | None = None
    related_problems: list[dict[str, Any]] = Field(default_factory=list)
    coverage: dict[str, Any] = Field(default_factory=dict)
    improvements: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    usage_summary: dict[str, Any] = Field(default_factory=dict)
    evidence: list[Evidence] = Field(default_factory=list)
