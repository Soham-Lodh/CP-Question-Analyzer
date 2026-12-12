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
    max_review_seconds: int = 300
    max_executions_per_review: int = 160
    max_output_bytes: int = 65_536
    compiler_batch_size: int = 8
    compiler_runs_per_minute: int = 60

    @classmethod
    def from_env(cls) -> "Settings":
        keys = [item.strip() for item in os.getenv("GROQ_API_KEYS", "").split(",") if item.strip()]
        return cls(
            groq_api_keys=list(dict.fromkeys(keys)),
            groq_quota_groups=[x.strip() for x in os.getenv("GROQ_QUOTA_GROUPS", "").split(",") if x.strip()],
            groq_model=os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile"),
            groq_fallback_models=[x.strip() for x in os.getenv("GROQ_FALLBACK_MODELS", "").split(",") if x.strip()],
            onlinecompiler_api_key=os.getenv("ONLINECOMPILER_API_KEY", "").strip(),
            onlinecompiler_base_url=os.getenv("ONLINECOMPILER_BASE_URL", "https://api.onlinecompiler.io").rstrip("/"),
            frontend_url=os.getenv("FRONTEND_URL", "http://localhost:5173").strip(),
            allowed_origins=[x.strip() for x in os.getenv("ALLOWED_ORIGINS", "http://localhost:5173").split(",") if x.strip()],
            max_upload_bytes=_int("MAX_UPLOAD_BYTES", 2_097_152),
            max_test_cases=_int("MAX_TEST_CASES", 100),
            max_active_reviews=_int("MAX_ACTIVE_REVIEWS", 4),
            max_review_seconds=_int("MAX_REVIEW_SECONDS", 300),
            max_executions_per_review=_int("MAX_EXECUTIONS_PER_REVIEW", 160),
            max_output_bytes=_int("MAX_OUTPUT_BYTES", 65_536),
            compiler_batch_size=_int("COMPILER_BATCH_SIZE", 8),
            compiler_runs_per_minute=_int("COMPILER_RUNS_PER_MINUTE", 60),
        )
