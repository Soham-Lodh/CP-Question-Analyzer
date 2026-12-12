from __future__ import annotations

import asyncio
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Callable


class QuotaUnavailable(RuntimeError):
    """Raised when a bounded wait cannot obtain provider capacity."""


@dataclass(slots=True)
class QuotaLease:
    pool: "QuotaPool"
    group: str
    units: int
    tokens: int
    acquired_at: float
    released: bool = False

    async def reconcile(self, *, actual_tokens: int | None = None, units_used: int | None = None) -> None:
        if self.released:
            return
        await self.pool.release(self, actual_tokens=actual_tokens, units_used=units_used)


@dataclass(slots=True)
class _Bucket:
    requests: deque[float] = field(default_factory=deque)
    tokens: deque[tuple[float, int]] = field(default_factory=deque)
    daily_requests: int = 0
    daily_tokens: int = 0
    day: int = 0
    inflight: int = 0
    quarantined: bool = False
    cooldown_until: float = 0.0


class QuotaPool:
    """Small, process-local reservation scheduler for shared provider groups.

    Reservations are made before dispatch and reconciled afterwards. The pool
    intentionally fails closed when configured limits are exhausted; it never
    rotates credentials merely to evade a shared organisation quota.
    """

    def __init__(
        self,
        groups: list[str],
        *,
        rpm: int,
        tpm: int,
        daily_requests: int,
        daily_tokens: int,
        concurrency: int,
        clock: Callable[[], float] = time.monotonic,
        wall_clock: Callable[[], float] = time.time,
    ) -> None:
        self.groups = list(dict.fromkeys(groups)) or ["default"]
        self.rpm = rpm
        self.tpm = tpm
        self.daily_requests = daily_requests
        self.daily_tokens = daily_tokens
        self.concurrency = concurrency
        self.clock = clock
        self.wall_clock = wall_clock
        self._buckets = {group: _Bucket() for group in self.groups}
        self._lock = asyncio.Lock()
        self._wake = asyncio.Event()
        self._cursor = 0

    def _trim(self, bucket: _Bucket, now: float) -> None:
        while bucket.requests and now - bucket.requests[0] >= 60:
            bucket.requests.popleft()
        while bucket.tokens and now - bucket.tokens[0][0] >= 60:
            bucket.tokens.popleft()
        day = int(self.wall_clock() // 86_400)
        if bucket.day != day:
            bucket.day = day
            bucket.daily_requests = 0
            bucket.daily_tokens = 0

    def _eligible(self, group: str, *, tokens: int, now: float) -> tuple[bool, float]:
        bucket = self._buckets[group]
        self._trim(bucket, now)
        if bucket.quarantined:
            return False, float("inf")
        if bucket.cooldown_until > now:
            return False, bucket.cooldown_until - now
        if bucket.inflight >= self.concurrency:
            return False, 0.25
        if len(bucket.requests) >= self.rpm:
            return False, max(0.05, 60 - (now - bucket.requests[0]))
        used_tokens = sum(value for _, value in bucket.tokens)
        if used_tokens + tokens > self.tpm:
            return False, max(0.05, 60 - (now - bucket.tokens[0][0])) if bucket.tokens else 60.0
        if bucket.daily_requests >= self.daily_requests or bucket.daily_tokens + tokens > self.daily_tokens:
            return False, max(1.0, 86_400 - (self.wall_clock() % 86_400))
        return True, 0.0

    async def acquire(self, *, tokens: int, timeout: float, owner: str = "review") -> QuotaLease:
        tokens = max(1, tokens)
        deadline = self.clock() + max(0.0, timeout)
        while True:
            async with self._lock:
                now = self.clock()
                ordered = self.groups[self._cursor % len(self.groups):] + self.groups[: self._cursor % len(self.groups)]
                self._cursor += 1
                waits: list[float] = []
                for group in ordered:
                    eligible, wait = self._eligible(group, tokens=tokens, now=now)
                    if eligible:
                        bucket = self._buckets[group]
                        bucket.requests.append(now)
                        bucket.tokens.append((now, tokens))
                        bucket.daily_requests += 1
                        bucket.daily_tokens += tokens
                        bucket.inflight += 1
                        return QuotaLease(self, group, 1, tokens, now)
                    if wait != float("inf"):
                        waits.append(wait)
                wait_for = min(waits, default=0.25)
            remaining = deadline - self.clock()
            if remaining <= 0:
                raise QuotaUnavailable(f"{owner} quota capacity is exhausted")
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=min(remaining, max(0.05, wait_for)))
            except asyncio.TimeoutError:
                pass
            self._wake.clear()

    async def release(self, lease: QuotaLease, *, actual_tokens: int | None = None, units_used: int | None = None) -> None:
        async with self._lock:
            bucket = self._buckets.get(lease.group)
            if bucket is not None:
                bucket.inflight = max(0, bucket.inflight - 1)
                if actual_tokens is not None and actual_tokens < lease.tokens:
                    reduction = lease.tokens - max(0, actual_tokens)
                    for index, (timestamp, value) in enumerate(bucket.tokens):
                        if timestamp == lease.acquired_at:
                            bucket.tokens[index] = (timestamp, max(0, value - reduction))
                            break
            lease.released = True
            self._wake.set()

    async def cooldown(self, group: str, seconds: float) -> None:
        async with self._lock:
            if group in self._buckets:
                self._buckets[group].cooldown_until = max(self._buckets[group].cooldown_until, self.clock() + max(0, seconds))
            self._wake.set()

    async def quarantine(self, group: str) -> None:
        async with self._lock:
            if group in self._buckets:
                self._buckets[group].quarantined = True
            self._wake.set()

    async def snapshot(self) -> dict[str, dict[str, int | bool]]:
        async with self._lock:
            now = self.clock()
            return {
                group: {"requests_last_minute": len(bucket.requests), "tokens_last_minute": sum(value for _, value in bucket.tokens), "inflight": bucket.inflight, "quarantined": bucket.quarantined}
                for group, bucket in ((group, self._buckets[group]) for group in self.groups)
                if not self._trim(bucket, now)
            }


class CompilerQuota:
    """Weighted compiler reservations: one unit is one remote test case."""

    def __init__(self, *, per_minute: int, pending_limit: int, monthly_limit: int, running_limit: int, clock: Callable[[], float] = time.monotonic, wall_clock: Callable[[], float] = time.time):
        self.per_minute = per_minute
        self.pending_limit = pending_limit
        self.monthly_limit = monthly_limit
        self.running_limit = running_limit
        self.clock = clock
        self.wall_clock = wall_clock
        self._recent: deque[tuple[float, int]] = deque()
        current = time.gmtime(self.wall_clock())
        self._month = (current.tm_year, current.tm_mon)
        self._month_used = 0
        self._pending = 0
        self._running = 0
        self._lock = asyncio.Lock()
        self._wake = asyncio.Event()

    def _trim(self, now: float) -> None:
        while self._recent and now - self._recent[0][0] >= 60:
            self._recent.popleft()
        current = time.gmtime(self.wall_clock())
        month = (current.tm_year, current.tm_mon)
        if month != self._month:
            self._month = month
            self._month_used = 0

    async def acquire(self, units: int, timeout: float) -> None:
        units = max(1, units)
        deadline = self.clock() + max(0, timeout)
        while True:
            async with self._lock:
                now = self.clock()
                self._trim(now)
                recent = sum(value for _, value in self._recent)
                if self._pending + units <= self.pending_limit and self._running < self.running_limit and recent + units <= self.per_minute and self._month_used + units <= self.monthly_limit:
                    self._pending += units
                    self._running += 1
                    self._recent.append((now, units))
                    self._month_used += units
                    return
                wait = 0.5 if recent + units > self.per_minute and self._recent else 0.25
            remaining = deadline - self.clock()
            if remaining <= 0:
                raise QuotaUnavailable("compiler quota capacity is exhausted")
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=min(remaining, wait))
            except asyncio.TimeoutError:
                pass
            self._wake.clear()

    async def release(self, units: int) -> None:
        async with self._lock:
            self._pending = max(0, self._pending - max(1, units))
            self._running = max(0, self._running - 1)
            self._wake.set()

    async def snapshot(self) -> dict[str, int]:
        async with self._lock:
            self._trim(self.clock())
            return {"pending": self._pending, "running": self._running, "minute_used": sum(value for _, value in self._recent), "month_used": self._month_used}


class InboundRateLimiter:
    """Bounded sliding-window admission limiter for anonymous clients."""

    def __init__(self, *, clock: Callable[[], float] = time.monotonic, max_clients: int = 10_000):
        self.clock = clock
        self.max_clients = max_clients
        self._hits: dict[str, deque[float]] = {}
        self._lock = asyncio.Lock()

    async def allow(self, client_id: str, *, limit: int, burst: int = 2) -> bool:
        now = self.clock()
        async with self._lock:
            for key, values in list(self._hits.items()):
                while values and now - values[0] >= 60:
                    values.popleft()
                if not values:
                    self._hits.pop(key, None)
            if client_id not in self._hits and len(self._hits) >= self.max_clients:
                return False
            values = self._hits.setdefault(client_id, deque())
            if len(values) >= limit + max(0, burst):
                return False
            values.append(now)
            return True
