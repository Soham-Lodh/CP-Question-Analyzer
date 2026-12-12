import pytest

from app.config import Settings
from app.review import ReviewService
from app.schemas import ExecutionEvidence, Submission, TestCase as CaseModel


class FakeCompiler:
    async def run(self, solution, cases, policy, time_limit_ms, memory_limit_mb, progress=None, deadline=None):
        result = [ExecutionEvidence(test_id=item.id, status="passed", input=str(item.input), expected=str(item.expected), actual=str(item.expected)) for item in cases]
        if progress:
            await progress(len(result), len(cases), "mock batch complete")
        return result


class FakeReviewer:
    available = True

    async def audit(self, module_id, label, submission, evidence, budget=None):
        return {"status": "completed", "findings": []}


def submission():
    return Submission(title="Maximum element", statement="Given an array, print its maximum element with an exact output contract.", input_format="raw stdin", output_format="integer", review_mode="complete", intended_algorithm="linear scan O(n)", reference_solution={"language": "python", "source": "print(1)"}, constraints=[{"name": "n", "type": "integer", "min": 1, "max": 10}], time_limit_ms=2000, memory_limit_mb=128, editorial="Scan every item and retain the largest value.", consent_external_processing=True)


@pytest.mark.asyncio
async def test_hundred_cases_are_sampled_for_ai_but_all_execute():
    cases = [CaseModel(id=f"case-{i}", row=i + 2, input=str(i), expected=str(i)) for i in range(100)]
    service = ReviewService(Settings(max_review_seconds=20, max_ai_calls_per_review=12, max_review_tokens=60000), FakeCompiler(), FakeReviewer())
    events = [event async for event in service.stream(submission(), cases, lambda *_: None)]
    report = next(event["data"]["report"] for event in events if event["event"] == "report")
    assert len(report["executions"]) == 100
    assert report["coverage"]["supplied_cases"] == 100
    assert report["verdict"] == "CHECKS_PASSED"


@pytest.mark.asyncio
async def test_no_reference_is_insufficient_evidence_not_a_pass():
    data = submission().model_dump()
    data.update({"review_mode": "quick", "reference_solution": None})
    value = Submission.model_validate(data)
    cases = [CaseModel(id="case-1", row=2, input="1", expected="1")]
    events = [event async for event in ReviewService(Settings(max_review_seconds=20), FakeCompiler(), FakeReviewer()).stream(value, cases, lambda *_: None)]
    report = next(event["data"]["report"] for event in events if event["event"] == "report")
    assert report["verdict"] == "INSUFFICIENT_EVIDENCE"


@pytest.mark.asyncio
async def test_constraint_violation_is_confirmed_and_evidence_references_are_valid():
    cases = [CaseModel(id="outside", row=2, input={"n": 99}, expected=99)]
    events = [event async for event in ReviewService(Settings(max_review_seconds=20), FakeCompiler(), FakeReviewer()).stream(submission(), cases, lambda *_: None)]
    report = next(event["data"]["report"] for event in events if event["event"] == "report")
    finding = next(item for item in report["findings"] if item["component"] == "constraints")
    assert finding["evidence_status"] == "confirmed"
    known = {item["id"] for item in report["evidence"]}
    assert all(ref in known for item in report["findings"] for ref in item["evidence_refs"])
