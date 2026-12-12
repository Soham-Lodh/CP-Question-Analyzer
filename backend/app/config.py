from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv


BACKEND_DIR = Path(__file__).resolve().parents[1]
load_dotenv(BACKEND_DIR / ".env")


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except ValueError:
        return default


def _positive(name: str, default: int, *, minimum: int = 1) -> int:
    value = _int(name, default)
    if value < minimum:
        raise ValueError(f"{name} must be >= {minimum}")
    return value


def _csv(name: str) -> list[str]:
    return [item.strip() for item in os.getenv(name, "").split(",") if item.strip()]


@dataclass(slots=True)
class Settings:
    groq_api_keys: list[str] = field(default_factory=list)
    groq_quota_groups: list[str] = field(default_factory=list)
    groq_model: str = "llama-3.3-70b-versatile"
    groq_fallback_models: list[str] = field(default_factory=list)
    onlinecompiler_api_key: str = ""
    onlinecompiler_base_url: str = "https://api.onlinecompiler.io"
    frontend_url: str = "http://localhost:5173"
    allowed_origins: list[str] = field(default_factory=lambda: ["http://localhost:5173"])
    max_upload_bytes: int = 2_097_152
    max_test_cases: int = 100
    max_active_reviews: int = 4
    max_pending_reviews: int = 8
    max_ai_inflight: int = 8
    max_exec_inflight: int = 4
    max_review_seconds: int = 300
    max_ai_calls_per_review: int = 12
    max_executions_per_review: int = 160
    max_review_tokens: int = 60_000
    max_output_bytes: int = 65_536
    compiler_batch_size: int = 8
    compiler_runs_per_minute: int = 60
    compiler_pending_limit: int = 32
    compiler_monthly_limit: int = 100_000
    groq_rpm_per_group: int = 30
    groq_tpm_per_group: int = 30_000
    groq_daily_requests_per_group: int = 1_000
    groq_daily_tokens_per_group: int = 100_000
    groq_group_concurrency: int = 2
    groq_max_wait_seconds: int = 20
    trusted_proxies: list[str] = field(default_factory=list)
    review_starts_per_minute: int = 3
    preview_requests_per_minute: int = 10
    rate_burst: int = 2

    @classmethod
    def from_env(cls) -> "Settings":
        raw_keys = _csv("GROQ_API_KEYS")
        raw_groups = _csv("GROQ_QUOTA_GROUPS")
        if raw_groups and len(raw_groups) != len(raw_keys):
            raise ValueError("GROQ_QUOTA_GROUPS must contain one group for every GROQ_API_KEYS entry")
        if len(set(raw_keys)) != len(raw_keys):
            raise ValueError("GROQ_API_KEYS contains duplicate credentials")
        groups = raw_groups or [f"key-{index + 1}" for index in range(len(raw_keys))]
        values = cls(
            groq_api_keys=raw_keys,
            groq_quota_groups=groups,
            groq_model=os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile"),
            groq_fallback_models=_csv("GROQ_FALLBACK_MODELS"),
            onlinecompiler_api_key=os.getenv("ONLINECOMPILER_API_KEY", "").strip(),
            onlinecompiler_base_url=os.getenv("ONLINECOMPILER_BASE_URL", "https://api.onlinecompiler.io").rstrip("/"),
            frontend_url=os.getenv("FRONTEND_URL", "http://localhost:5173").strip(),
            allowed_origins=[x.strip() for x in os.getenv("ALLOWED_ORIGINS", "http://localhost:5173").split(",") if x.strip()],
            max_upload_bytes=_positive("MAX_UPLOAD_BYTES", 2_097_152),
            max_test_cases=_positive("MAX_TEST_CASES", 100),
            max_active_reviews=_positive("MAX_ACTIVE_REVIEWS", 4),
            max_pending_reviews=_positive("MAX_PENDING_REVIEWS", 8, minimum=0),
            max_ai_inflight=_positive("MAX_AI_INFLIGHT", 8),
            max_exec_inflight=_positive("MAX_EXEC_INFLIGHT", 4),
            max_review_seconds=_positive("MAX_REVIEW_SECONDS", 300),
            max_ai_calls_per_review=_positive("MAX_AI_CALLS_PER_REVIEW", 12),
            max_executions_per_review=_positive("MAX_EXECUTIONS_PER_REVIEW", 160),
            max_review_tokens=_positive("MAX_REVIEW_TOKENS", 60_000),
            max_output_bytes=_positive("MAX_OUTPUT_BYTES", 65_536),
            compiler_batch_size=_positive("COMPILER_BATCH_SIZE", 8),
            compiler_runs_per_minute=_positive("COMPILER_RUNS_PER_MINUTE", 60),
            compiler_pending_limit=_positive("COMPILER_PENDING_LIMIT", 32),
            compiler_monthly_limit=_positive("COMPILER_MONTHLY_LIMIT", 100_000),
            groq_rpm_per_group=_positive("GROQ_RPM_PER_GROUP", 30),
            groq_tpm_per_group=_positive("GROQ_TPM_PER_GROUP", 30_000),
            groq_daily_requests_per_group=_positive("GROQ_DAILY_REQUESTS_PER_GROUP", 1_000),
            groq_daily_tokens_per_group=_positive("GROQ_DAILY_TOKENS_PER_GROUP", 100_000),
            groq_group_concurrency=_positive("GROQ_GROUP_CONCURRENCY", 2),
            groq_max_wait_seconds=_positive("GROQ_MAX_WAIT_SECONDS", 20),
            trusted_proxies=_csv("TRUSTED_PROXIES"),
            review_starts_per_minute=_positive("REVIEW_STARTS_PER_MINUTE", 3),
            preview_requests_per_minute=_positive("PREVIEW_REQUESTS_PER_MINUTE", 10),
            rate_burst=_positive("RATE_BURST", 2),
        )
        if values.compiler_batch_size > min(32, values.max_test_cases):
            raise ValueError("COMPILER_BATCH_SIZE cannot exceed 32 or MAX_TEST_CASES")
        return values
