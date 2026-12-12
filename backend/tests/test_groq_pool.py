import pytest

from app.config import Settings
from app.llm import GroqReviewer


@pytest.mark.asyncio
async def test_groq_key_pool_round_robins_without_exposing_keys():
    reviewer = GroqReviewer(Settings(groq_api_keys=["secret-a", "secret-b", "secret-c"]))
    assert await reviewer._ordered_keys() == ["secret-a", "secret-b", "secret-c"]
    assert await reviewer._ordered_keys() == ["secret-b", "secret-c", "secret-a"]
    assert await reviewer._ordered_keys() == ["secret-c", "secret-a", "secret-b"]
    await reviewer.aclose()
