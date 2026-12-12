import httpx
import pytest

from app.config import Settings
from app.execution import CompilerAdapter
from app.schemas import ReferenceSolution, TestCase as CaseModel


class FakeCompilerClient:
    def __init__(self, payload):
        self.payload = payload

    async def post(self, *args, **kwargs):
        request = httpx.Request("POST", "https://compiler.test/api/run-tests/")
        return httpx.Response(200, json=self.payload, request=request)


def settings():
    return Settings(onlinecompiler_api_key="compiler", max_review_seconds=20, compiler_batch_size=8, max_executions_per_review=20)


def case():
    return CaseModel(id="one", row=2, input="1\n", expected="1\n")


@pytest.mark.asyncio
async def test_provider_timeout_overrides_matching_stdout():
    client = FakeCompilerClient({"tests": [{"status": "time_limit_exceeded", "output": "1\n", "time": 30}]})
    result = await CompilerAdapter(settings(), client).run(ReferenceSolution(language="python", source="print(1)"), [case()], "exact", 1000, 128)
    assert result[0].status == "timeout"


@pytest.mark.asyncio
async def test_missing_stdout_is_not_an_empty_success():
    client = FakeCompilerClient({"tests": [{"status": "accepted"}]})
    result = await CompilerAdapter(settings(), client).run(ReferenceSolution(language="python", source="print(1)"), [case()], "exact", 1000, 128)
    assert result[0].status == "inconclusive"


def test_python_function_wrapper_is_deterministic_and_does_not_execute_locally():
    adapter = CompilerAdapter(settings(), FakeCompilerClient({}))
    solution = ReferenceSolution(language="python", style="function", source="def two_sum(nums, target):\n    return True", entrypoint="two_sum", parameters=["nums:integer[]", "target:integer"], return_type="boolean")
    wrapper = adapter._prepare_code(solution)
    assert "__pc_json.load" in wrapper
    assert "two_sum(__pc_args[\"nums\"], __pc_args[\"target\"])" in wrapper
