from __future__ import annotations

import io
import json
import time
import uuid
import asyncio
from contextlib import asynccontextmanager
from typing import Annotated

import httpx
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from openpyxl import Workbook

from .config import Settings
from .execution import CompilerAdapter
from .llm import GroqReviewer
from .parsers import ParseError, parse_test_file
from .quotas import InboundRateLimiter
from .review import ReviewService
from .schemas import PreviewResponse, Submission


settings = Settings.from_env()
http_client: httpx.AsyncClient | None = None
groq_reviewer: GroqReviewer | None = None
active_reviews = 0
pending_reviews = 0
admission_lock = asyncio.Lock()
inbound_limiter = InboundRateLimiter()


@asynccontextmanager
async def lifespan(_: FastAPI):
    global http_client, groq_reviewer
    http_client = httpx.AsyncClient(follow_redirects=False, limits=httpx.Limits(max_connections=8, max_keepalive_connections=4))
    groq_reviewer = GroqReviewer(settings)
    yield
    if groq_reviewer is not None:
        await groq_reviewer.aclose()
    await http_client.aclose()
    http_client = None
    groq_reviewer = None


app = FastAPI(title="CP Problem Auditor", version="0.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=settings.allowed_origins, allow_credentials=False, allow_methods=["GET", "POST"], allow_headers=["*"])


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/readyz")
async def readyz() -> dict[str, object]:
    return {"ready": True, "groq_configured": bool(settings.groq_api_keys), "groq_key_count": len(settings.groq_api_keys), "groq_quota_group_count": len(set(settings.groq_quota_groups)), "compiler_configured": bool(settings.onlinecompiler_api_key), "persistent_storage": False}


@app.get("/api/capabilities")
async def capabilities() -> dict[str, object]:
    return {"languages": ["c", "cpp", "python", "java"], "review_modes": ["quick", "complete"], "file_formats": ["csv", "xlsx"], "execution_styles": ["standard_io", "function"], "test_case_modes": ["raw", "json"], "comparison_policies": ["exact", "tokens", "numeric", "json", "unordered", "custom"], "limits": {"max_upload_bytes": settings.max_upload_bytes, "max_test_cases": settings.max_test_cases, "max_review_seconds": settings.max_review_seconds, "max_output_bytes": settings.max_output_bytes, "compiler_batch_size": settings.compiler_batch_size, "compiler_pending_limit": settings.compiler_pending_limit}, "providers": {"compiler": "OnlineCompiler.io", "ai": "Groq"}, "corpus": {"available": False, "message": "Configure a permitted local corpus to enable verified similarity retrieval."}}


@app.get("/api/templates/{format_name}")
async def template(format_name: str) -> Response:
    if format_name == "csv":
        body = 'id,input,output,category,explanation\ncase-1,"2 3","5",sample,"Add two integers"\n'
        return Response(content=body, media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="test-cases-template.csv"'})
    if format_name == "xlsx":
        workbook = Workbook()
        sheet = workbook.active
        sheet.append(["id", "input", "output", "category", "explanation"])
        sheet.append(["case-1", "2 3", "5", "sample", "Add two integers"])
        buffer = io.BytesIO()
        workbook.save(buffer)
        return Response(content=buffer.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": 'attachment; filename="test-cases-template.xlsx"'})
    raise HTTPException(404, "format must be csv or xlsx")


async def read_upload(file: UploadFile) -> bytes:
    data = await file.read(settings.max_upload_bytes + 1)
    if len(data) > settings.max_upload_bytes:
        raise HTTPException(413, f"file exceeds {settings.max_upload_bytes} bytes")
    return data


def client_identity(request: Request) -> str:
    peer = request.client.host if request.client else "unknown"
    if peer in settings.trusted_proxies:
        forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        if forwarded:
            return forwarded
    return peer


@app.post("/api/tests/preview", response_model=PreviewResponse)
async def preview(request: Request, file: Annotated[UploadFile, File(...)], cell_mode: str = Form("raw")) -> PreviewResponse:
    if not await inbound_limiter.allow(client_identity(request), limit=settings.preview_requests_per_minute, burst=settings.rate_burst):
        raise HTTPException(429, "preview rate limit exceeded", headers={"Retry-After": "60"})
    data = await read_upload(file)
    try:
        cases, errors, total, format_name = parse_test_file(file.filename or "", data, settings.max_test_cases, cell_mode)
    except ParseError as exc:
        raise HTTPException(422, str(exc)) from exc
    return PreviewResponse(format=format_name, cases=cases, errors=errors, total_rows=total, accepted_rows=len(cases))


@app.post("/api/reviews/stream")
async def review_stream(request: Request, metadata: Annotated[str, Form(...)], file: Annotated[UploadFile, File(...)]) -> StreamingResponse:
    global active_reviews, pending_reviews
    reserved = False
    try:
        submission = Submission.model_validate_json(metadata)
    except Exception as exc:
        raise HTTPException(422, f"invalid submission metadata: {exc}") from exc
    if not submission.consent_external_processing:
        raise HTTPException(422, "consent_external_processing must be true before provider processing")
    if not await inbound_limiter.allow(client_identity(request), limit=settings.review_starts_per_minute, burst=settings.rate_burst):
        raise HTTPException(429, "review start rate limit exceeded", headers={"Retry-After": "60"})
    async with admission_lock:
        if active_reviews >= settings.max_active_reviews or pending_reviews >= settings.max_pending_reviews:
            return JSONResponse({"detail": "review capacity is full; retry after a short wait"}, status_code=503, headers={"Retry-After": "5"})
        pending_reviews += 1
        reserved = True
    try:
        data = await read_upload(file)
    except Exception:
        async with admission_lock:
            pending_reviews = max(0, pending_reviews - 1)
        raise
    try:
        cases, errors, _, _ = parse_test_file(file.filename or "", data, settings.max_test_cases, submission.test_case_mode)
    except ParseError as exc:
        async with admission_lock:
            pending_reviews = max(0, pending_reviews - 1)
        raise HTTPException(422, str(exc)) from exc
    if errors:
        async with admission_lock:
            pending_reviews = max(0, pending_reviews - 1)
        raise HTTPException(422, {"message": "test file contains invalid rows", "errors": errors})
    if not cases:
        async with admission_lock:
            pending_reviews = max(0, pending_reviews - 1)
        raise HTTPException(422, "test file must contain at least one valid case")
    async with admission_lock:
        pending_reviews = max(0, pending_reviews - 1)
        active_reviews += 1
        reserved = False

    async def events():
        global active_reviews
        try:
            assert http_client is not None
            service = ReviewService(settings, CompilerAdapter(settings, http_client), groq_reviewer or GroqReviewer(settings))
            async for item in service.stream(submission, cases, lambda *_: _noop()):
                yield f"event: {item['event']}\ndata: {json.dumps(item['data'], ensure_ascii=False)}\n\n"
        finally:
            async with admission_lock:
                active_reviews = max(0, active_reviews - 1)

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no", "X-Content-Type-Options": "nosniff"})


async def _noop() -> None:
    return None
