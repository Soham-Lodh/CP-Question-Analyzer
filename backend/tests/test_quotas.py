import pytest

from app.quotas import CompilerQuota, QuotaPool, QuotaUnavailable


@pytest.mark.asyncio
async def test_groq_group_quota_blocks_second_request_until_release():
    pool = QuotaPool(["org-a"], rpm=1, tpm=100, daily_requests=10, daily_tokens=1000, concurrency=1)
    lease = await pool.acquire(tokens=10, timeout=0.1)
    with pytest.raises(QuotaUnavailable):
        await pool.acquire(tokens=10, timeout=0.01)
    await lease.reconcile(actual_tokens=5)


@pytest.mark.asyncio
async def test_independent_groq_groups_can_each_reserve_capacity():
    pool = QuotaPool(["org-a", "org-b"], rpm=1, tpm=100, daily_requests=10, daily_tokens=1000, concurrency=1)
    first = await pool.acquire(tokens=10, timeout=0.1)
    second = await pool.acquire(tokens=10, timeout=0.1)
    assert first.group != second.group
    await first.reconcile()
    await second.reconcile()


@pytest.mark.asyncio
async def test_compiler_quota_is_weighted_by_test_count():
    quota = CompilerQuota(per_minute=3, pending_limit=3, monthly_limit=10, running_limit=1)
    await quota.acquire(3, 0.1)
    with pytest.raises(QuotaUnavailable):
        await quota.acquire(1, 0.01)
    await quota.release(3)
